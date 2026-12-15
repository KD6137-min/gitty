import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { request } from 'node:http';
import { findGit } from '../server-runtime.mjs';
const project = fileURLToPath(new URL('../', import.meta.url));
const gitExe = findGit();

test('desktop service integration', { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'gitty-service-test-'));
  const repo = join(root, '仓库 with spaces'), dataDir = join(root, 'user-data');
  mkdirSync(repo); mkdirSync(dataDir);
  const git = (...args) => execFileSync(gitExe, ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'Gitty Test'); git('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(repo, '中文 文件.txt'), 'first\n'); git('add', '.'); git('commit', '-m', 'first commit 中文');
  const first = git('rev-parse', 'HEAD');
  git('tag', '-a', 'v-test', '-m', 'annotated');
  git('update-ref', 'refs/remotes/origin/main', first);
  const ready = join(dataDir, 'ready.json');
  const child = spawn(process.execPath, [join(project, 'server.mjs'), `--repo=${repo}`], {
    cwd: root, windowsHide: true, env: { ...process.env, PORT: '0', GITTY_DATA_DIR: dataDir,
      GITTY_READY_FILE: ready, GITTY_PARENT_PID: String(process.pid), GITTY_GIT: gitExe }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', x => logs += x); child.stderr.on('data', x => logs += x);
  t.after(async () => {
    if (child.exitCode === null) { const exited = new Promise(r => child.once('exit', r)); child.kill(); await exited; }
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('gitty-service-test-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  });
  let connection;
  for (let i = 0; i < 150; i++) {
    try { connection = JSON.parse(readFileSync(ready)); break; } catch {}
    if (child.exitCode !== null) throw Error(logs);
    await delay(50);
  }
  assert.ok(connection, logs); assert.equal(connection.pid, child.pid); assert.match(connection.token, /^[a-f0-9]{64}$/);
  const api = (path, options = {}) => fetch(connection.url + path, { ...options,
    headers: { 'X-Gitty-Token': connection.token, ...options.headers }, signal: AbortSignal.timeout(10000) });
  const graph = async () => (await api('/api/graph')).json();
  const switchRepo = async path => (await api('/api/repo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) })).json();
  await t.test('dynamic loopback port, CORS and normalized-path authentication', async () => {
    assert.notEqual(new URL(connection.url).port, '0');
    assert.equal((await fetch(connection.url + '/api/graph')).status, 401);
    assert.equal((await api('/api/graph', { headers: { Origin: 'https://evil.test' } })).status, 403);
    const wrongHost = await new Promise((resolveStatus, reject) => {
      const req = request(connection.url, { path: '/api/graph', headers: { Host: 'evil.test' } }, r => { r.resume(); resolveStatus(r.statusCode); });
      req.on('error', reject); req.end();
    });
    assert.equal(wrongHost, 403);
    assert.equal((await api('/api/graph', { method: 'POST' })).status, 405);
    const preflight = await api('/api/graph', { method: 'OPTIONS', headers: { Origin: 'http://tauri.localhost' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
    const status = await new Promise((resolveStatus, reject) => {
      const req = request(connection.url, { path: '/other/../api/graph' }, r => { r.resume(); resolveStatus(r.statusCode); });
      req.on('error', reject); req.end();
    });
    assert.equal(status, 401);
  });
  await t.test('split panes keep graph, selection and commit details isolated', async () => {
    const second = join(root, 'second-repo'); mkdirSync(second);
    const otherGit = (...args) => execFileSync(gitExe, ['-C', second, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    otherGit('init', '-b', 'main');otherGit('config', 'user.name', 'Second Repo');otherGit('config', 'user.email', 'second@example.invalid');
    writeFileSync(join(second, 'second.txt'), 'second\n');otherGit('add', '.');otherGit('commit', '-m', 'second commit');
    const otherHash = otherGit('rev-parse', 'HEAD');
    const select = await (await api('/api/repo?pane=right', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: second }) })).json();
    assert.equal(basename(select.repo), basename(second));
    assert.equal((await graph()).repo, repo);
    const right = await (await api('/api/graph?pane=right')).json();
    assert.equal(right.repo, select.repo);assert.equal(right.commits[0].hash, otherHash);
    assert.equal((await (await api('/api/repos?pane=right')).json()).current, select.repo);
    assert.equal((await (await api('/api/repos?pane=left')).json()).current, repo);
    assert.equal((await (await api('/api/commit/' + otherHash + '?pane=right')).json()).hash, otherHash);
    assert.equal((await (await api('/api/commit/' + otherHash)).json()).ok, false);
    assert.equal((await (await api('/api/fetch?pane=right', { method: 'POST' })).json()).repo, select.repo);
    assert.deepEqual(JSON.parse(readFileSync(join(dataDir, '.split-repos.json'))), { left: repo, right: select.repo });
    assert.equal((await api('/split.html')).status, 200);
    assert.equal((await api('/split.js')).status, 200);
  });
  await t.test('fetch API returns repository-scoped results without remotes', async () => {
    const result = await (await api('/api/fetch', { method: 'POST' })).json();
    assert.equal(result.ok, true); assert.equal(result.repo, repo); assert.deepEqual(result.remotes, []);
  });
  await t.test('graph, remote refs, annotated tags and Unicode commit details', async () => {
    const g = await graph(); assert.equal(g.ok, true); assert.equal(g.commits[0].hash, first);
    assert.equal(g.tags[0].hash, first); assert.ok(g.refs.some(r => r.kind === 'remote'));
    assert.match(g.graphKey, /^[a-f0-9]{64}$/);
    const detail = await (await api('/api/commit/' + first)).json();
    assert.equal(detail.files[0].path, '中文 文件.txt'); assert.equal(detail.subject, 'first commit 中文');
  });
  await t.test('malformed paths, JSON and empty repository paths do not crash service', async () => {
    assert.equal((await api('/api/commit/%ZZ')).status, 400);
    assert.equal((await api('/api/commit/--all')).status, 200);
    assert.equal((await (await api('/api/repo', { method: 'POST', body: '{' })).json()).ok, false);
    assert.equal((await (await api('/api/repo', { method: 'POST', body: 'x'.repeat(110000) })).json()).ok, false);
    assert.equal((await switchRepo('')).ok, false);
    assert.equal((await graph()).ok, true);
  });
  await t.test('polling updates worktree status without changing graph fingerprint', async () => {
    const before = await graph(); writeFileSync(join(repo, '未跟踪.txt'), 'new\n'); await delay(1650);
    const after = await graph(); assert.equal(after.status.untracked, 1); assert.equal(before.graphKey, after.graphKey);
  });
  await t.test('linked worktree graph changes even if .git-file watcher does not fire', async () => {
    const worktree = join(root, 'linked 中文'); git('worktree', 'add', '-b', 'linked', worktree);
    assert.equal((await switchRepo(worktree)).ok, true);
    const before = await graph();
    execFileSync(gitExe, ['-C', worktree, 'commit', '--allow-empty', '-m', 'linked change'], { windowsHide: true });
    await delay(1650);
    const after = await graph(); assert.equal(after.ok, true); assert.notEqual(before.graphKey, after.graphKey);
    assert.ok(after.commits.some(c => c.subject === 'linked change'));
    assert.equal((await switchRepo(repo)).ok, true);
  });
  await t.test('detached HEAD commits are shown with a current HEAD marker', async () => {
    git('checkout', '--detach', first); git('commit', '--allow-empty', '-m', 'detached only'); await delay(1650);
    const g = await graph(); assert.equal(g.ok, true);
    assert.ok(g.commits.some(c => c.subject === 'detached only'));
    assert.ok(g.refs.some(r => r.current && r.name === 'HEAD (detached)'));
  });
  await t.test('full-DAG published state and exact counts follow remote updates', async () => {
    const tree = git('rev-parse', 'HEAD^{tree}');
    const make = (subject, parents) => git('commit-tree', tree, ...parents.flatMap(p => ['-p', p]), '-m', subject);
    const left = make('published on second parent', [first]);
    const right = make('remote work', [first]);
    const merge = make('remote merge', [right, left]);
    const tip = make('new remote work', [merge]);
    git('update-ref', 'refs/heads/topic', left);
    git('update-ref', 'refs/heads/alias', left);
    git('update-ref', 'refs/remotes/origin/topic', tip);
    git('config', 'remote.origin.url', join(root, 'missing-remote'));
    git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
    git('config', 'branch.topic.remote', 'origin');
    git('config', 'branch.topic.merge', 'refs/heads/topic');
    await delay(1650);
    let g = await graph(); assert.equal(g.ok, true);
    assert.equal(g.commits.find(c => c.hash === left).remote, true);
    assert.equal(g.commits.find(c => c.hash === left).local, true);
    assert.equal(g.commits.find(c => c.hash === tip).local, false);
    assert.equal(g.refs.find(r => r.name === 'topic').ahead, 0);
    assert.equal(g.refs.find(r => r.name === 'topic').behind, 3);
    assert.equal(g.refs.find(r => r.name === 'alias').tracking, 'none');
    const key = g.graphKey;
    git('update-ref', 'refs/remotes/origin/topic', right); // force-update excludes the second parent
    await delay(1650);
    g = await graph(); assert.notEqual(g.graphKey, key);
    assert.equal(g.commits.find(c => c.hash === left).remote, false);
    assert.equal(g.refs.find(r => r.name === 'topic').ahead, 1);
    assert.equal(g.refs.find(r => r.name === 'topic').behind, 1);
    const failure = await (await api('/api/fetch', { method: 'POST' })).json();
    assert.equal(failure.ok, false);
    g = await graph(); assert.equal(g.remoteSync.ok, false); assert.ok(g.remoteSync.checkedAt);
    assert.match(g.remoteSync.error, /origin/);
    assert.match((await api('/graph-state.mjs')).headers.get('content-type'), /javascript/);
  });
  await t.test('graph API exposes patch-verified cherry-pick provenance without changing ancestry', async () => {
    git('checkout','-b','pick-source',first);
    writeFileSync(join(repo,'pick.txt'),'the picked change\n');git('add','pick.txt');git('commit','-m','picked change');
    const source=git('rev-parse','HEAD');
    git('checkout','-b','pick-target',first);
    writeFileSync(join(repo,'work.txt'),'independent target work\n');git('add','work.txt');git('commit','-m','target work');
    const parent=git('rev-parse','HEAD');git('cherry-pick','-x',source);const picked=git('rev-parse','HEAD');
    await delay(1650);
    const g=await graph();assert.equal(g.ok,true);
    const c=g.commits.find(c=>c.hash===picked);assert.deepEqual(c.parents,[parent]);
    assert.deepEqual(c.cherryPick,{source,evidence:'trailer+patch'});
    assert.equal(g.commits.find(c=>c.hash===source).cherryPick,undefined);
    assert.ok(g.commits.every(c=>!('cherryPickHint' in c)));
    assert.equal((await api('/cherry-pick.css')).status,200);
    assert.match((await api('/cherry-pick.mjs')).headers.get('content-type'),/javascript/);
  });
  await t.test('empty repository and recent-repository persistence', async () => {
    const empty = join(root, 'empty'); mkdirSync(empty);
    execFileSync(gitExe, ['-C', empty, 'init', '-b', 'main'], { windowsHide: true });
    assert.equal((await switchRepo(empty)).ok, true);
    const g = await graph(); assert.equal(g.ok, true); assert.deepEqual(g.commits, []);
    const recent = JSON.parse(readFileSync(join(dataDir, '.recent-repos.json')));
    assert.equal(recent[0], g.repo);
    assert.equal((await api('/')).status, 200);
    assert.equal((await api('/server.mjs')).status, 404);
    assert.equal((await api('/style.css')).status, 200);
  });
});
