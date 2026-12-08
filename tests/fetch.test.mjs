import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { githubHttpsUrl, isSshTransportFailure, fetchError, fetchRemotes, createFetchCoordinator, fetchRepository } from '../server-fetch.mjs';
import { findGit } from '../server-runtime.mjs';
const failure = stderr => Object.assign(new Error('command failed'), { stderr, code: 128 });
const denied = () => failure('git@github.com: Permission denied (publickey).');
const ssh = 'git@github.com:owner/repo.git';

function mock(remotes) {
  const calls = [];
  const run = async args => {
    calls.push(args);
    const command = args[0] === '-c' ? args.slice(args.findIndex(x => ['remote', 'fetch'].includes(x))) : args;
    const overridden = args[0] === '-c';
    if (command[0] === 'remote' && command.length === 1) return Object.keys(remotes).join('\n');
    const name = command.at(-1);
    if (command[0] === 'remote') return overridden ? (remotes[name].rewrite || githubHttpsUrl(remotes[name].url)) : remotes[name].url;
    if (command[0] === 'config') {
      const match = /^remote\.(.*)\.(skipFetchAll|skipDefaultUpdate|url)$/.exec(name);
      assert.ok(match, name);
      const r = remotes[match[1]];
      return match[2] === 'url' ? (r.raw || r.url) : String(r[match[2]] || false);
    }
    assert.equal(command[0], 'fetch');
    if (overridden && remotes[name].httpsError) throw remotes[name].httpsError;
    if (!overridden && remotes[name].error) throw remotes[name].error;
    return '';
  };
  return { run, calls, fetches: () => calls.filter(args => args.includes('fetch')) };
}

test('only known GitHub SSH URLs map to HTTPS', () => {
  for (const url of [ssh, 'ssh://git@github.com/owner/repo.git', 'ssh://git@github.com:22/owner/repo.git', 'ssh://git@ssh.github.com:443/owner/repo.git', 'git@github.com:owner/repo'])
    assert.equal(githubHttpsUrl(url), 'https://github.com/owner/' + (url.endsWith('.git') ? 'repo.git' : 'repo'));
  for (const url of ['https://github.com/owner/repo.git', 'git@gitlab.com:owner/repo', 'git@work:owner/repo', 'ssh://git@github.com:2222/owner/repo', 'ssh://git:secret@github.com/owner/repo', 'git@github.com:owner/repo?token=secret', 'git@github.com:owner/../other', 'file:///repo', 'C:/repo', 'git@github.com:owner/repo/sub', 'ssh://git@github.com/owner/repo#fragment'])
    assert.equal(githubHttpsUrl(url), null, url);
});

test('transport classification rejects trust, repository, disk and ref failures', () => {
  for (const text of ['Connection closed by 198.18.0.164 port 22', 'ssh: connect to host github.com port 22: Connection refused', 'Permission denied (publickey)', 'Could not resolve hostname github.com', 'Connection timed out', 'Network is unreachable'])
    assert.equal(isSshTransportFailure(failure(text)), true, text);
  for (const text of ['Host key verification failed.', 'REMOTE HOST IDENTIFICATION HAS CHANGED! Connection closed', 'cannot lock ref refs/remotes/origin/main', 'No space left on device; Connection reset', 'Repository not found', 'fatal: Could not read from remote repository.', 'Permission denied opening local file', 'Fetching submodule sub\nPermission denied (publickey)'])
    assert.equal(isSshTransportFailure(failure(text)), false, text);
  assert.equal(isSshTransportFailure({ killed: true }), false);
});

test('SSH success does not invoke HTTPS', async () => {
  const m = mock({ origin: { url: ssh } }); const result = await fetchRemotes(m.run);
  assert.equal(result.ok, true); assert.equal(result.remotes[0].fallback, false); assert.equal(m.fetches().length, 1);
});

test('SSH auth failure retries once via command-local HTTPS without changing origin', async () => {
  const m = mock({ origin: { url: ssh, error: denied() } }); const result = await fetchRemotes(m.run);
  assert.equal(result.ok, true); assert.equal(result.remotes[0].fallback, true); assert.equal(result.remotes[0].transport, 'https');
  assert.match(result.remotes[0].sshError, /publickey/); assert.equal(m.fetches().length, 2);
  assert.ok(m.fetches()[1].includes(`url.https://github.com/owner/repo.git.insteadOf=${ssh}`));
  assert.ok(m.fetches()[1].includes('--append')); assert.equal(m.fetches()[1].at(-1), 'origin');
  assert.ok(!m.calls.some(args => args.includes('set-url') || args.includes('--add')));
});

test('both errors are retained and secrets redacted when HTTPS also fails', async () => {
  const m = mock({ origin: { url: ssh, error: denied(), httpsError: failure("fatal: https://user:secret@github.com/owner/repo?token=private ghp_SECRET") } });
  const result = await fetchRemotes(m.run); assert.equal(result.ok, false); assert.equal(m.fetches().length, 2);
  assert.match(result.error, /SSH：[\s\S]*publickey[\s\S]*HTTPS：/);
  assert.doesNotMatch(JSON.stringify(result), /secret|private|ghp_SECRET/);
});

test('multi-remote partial success and skipFetchAll/legacy exclusions', async () => {
  const m = mock({ one: { url: ssh, error: denied() }, two: { url: 'https://github.com/owner/two', error: failure('TLS error') }, three: { url: ssh }, skipped: { url: ssh, skipFetchAll: true }, legacy: { url: ssh, skipDefaultUpdate: true } });
  const result = await fetchRemotes(m.run); assert.equal(result.ok, false); assert.equal(result.remotes[0].ok, true);
  assert.equal(result.remotes[2].ok, true); assert.equal(result.remotes[3].skipped, true); assert.equal(result.remotes[4].skipped, true);
  assert.equal(m.fetches().length, 4); assert.match(result.error, /two fetch/);
});

test('HTTPS, unsupported aliases, local errors and host key failures never fall back', async () => {
  for (const r of [{ url: 'https://github.com/owner/repo', error: denied() }, { url: 'git@work:owner/repo', error: denied() }, { url: ssh, error: failure('cannot lock ref') }, { url: ssh, error: failure('Host key verification failed') }]) {
    const m = mock({ origin: r }); assert.equal((await fetchRemotes(m.run)).ok, false); assert.equal(m.fetches().length, 1);
  }
});

test('URL rewrite conflicts stop fallback; resolved URL rewrites are supported', async () => {
  const conflict = mock({ origin: { url: ssh, error: denied(), rewrite: ssh } });
  const result = await fetchRemotes(conflict.run); assert.equal(result.ok, false); assert.match(result.error, /规则冲突/); assert.equal(conflict.fetches().length, 1);
  const resolved = mock({ origin: { url: ssh, raw: 'work:owner/repo.git', error: denied() } });
  assert.equal((await fetchRemotes(resolved.run)).ok, true);
  assert.ok(resolved.fetches()[1].includes('url.https://github.com/owner/repo.git.insteadOf=work:owner/repo.git'));
});

test('empty repository remote list is a successful no-op', async () => {
  assert.deepEqual(await fetchRemotes(mock({}).run), { ok: true, remotes: [] });
});

test('diagnostics do not expose credential-bearing command lines', () => {
  assert.equal(fetchError({ message: 'command https://user:pass@github.com/a/b', stderr: 'safe stderr' }), 'safe stderr');
  assert.doesNotMatch(fetchError({ message: 'https://user:pass@github.com/a?token=secret github_pat_PRIVATE' }), /pass|secret|PRIVATE/);
});

test('concurrent requests coalesce per repository and recover after rejection', async () => {
  let calls = 0, finish;
  const coordinator = createFetchCoordinator(async () => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const first = coordinator({ repo: 'a' }), second = coordinator({ repo: 'a' });
  assert.equal(first, second); await Promise.resolve(); assert.equal(calls, 1); finish({ ok: true }); await first;
  const next = coordinator({ repo: 'a' }); await Promise.resolve(); assert.equal(calls, 2); finish({ ok: true }); await next;
  let failures = 0; const reject = createFetchCoordinator(async () => { failures++; throw Error('failed'); });
  await assert.rejects(reject({ repo: 'a' })); await assert.rejects(reject({ repo: 'a' })); assert.equal(failures, 2);
});

test('real Git preserves custom refspecs, tags, pruning, config and dirty worktree on fallback', { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'gitty-fetch-test-'));
  t.after(() => { assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('gitty-fetch-test-')); rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); });
  const repo = join(root, 'work'), remote = join(root, 'source'); mkdirSync(repo); mkdirSync(remote);
  const exec = promisify(execFile); const gitBinary = findGit();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(root, 'absent'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const git = async (cwd, ...args) => (await exec(gitBinary, ['-C', cwd, ...args], { env, windowsHide: true })).stdout.trim();
  for (const cwd of [repo, remote]) { await git(cwd, 'init', '-b', 'main'); await git(cwd, 'config', 'user.name', 'Test'); await git(cwd, 'config', 'user.email', 'test@example.invalid'); }
  writeFileSync(join(remote, 'file'), 'v1'); await git(remote, 'add', '.'); await git(remote, 'commit', '-m', 'first');
  await git(remote, 'tag', 'v1'); const commit = await git(remote, 'rev-parse', 'HEAD');
  await git(repo, 'remote', 'add', 'origin', ssh);
  await git(repo, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/custom/*');
  await git(repo, 'config', 'remote.origin.pushurl', 'git@github.com:owner/push.git');
  const config = readFileSync(join(repo, '.git/config'));
  writeFileSync(join(repo, 'dirty'), 'do not touch');
  // Inject a transport failure, then replace only the HTTPS transport with a
  // local repository. All metadata/rewrite/refspec/prune behavior uses real Git.
  const run = async args => {
    if (args[0] === 'fetch') throw denied();
    if (args.includes('fetch')) args = args.map(arg => arg.replace('url.https://github.com/owner/repo.git.insteadOf=', `url.${remote.replaceAll('\\', '/')}.insteadOf=`));
    return git(repo, ...args);
  };
  assert.equal((await fetchRemotes(run)).ok, true);
  assert.equal(await git(repo, 'rev-parse', 'refs/remotes/custom/main'), commit);
  assert.equal(await git(repo, 'rev-parse', 'refs/tags/v1'), commit);
  await git(repo, 'update-ref', 'refs/remotes/custom/stale', commit);
  assert.equal((await fetchRemotes(run)).ok, true);
  await assert.rejects(git(repo, 'show-ref', '--verify', 'refs/remotes/custom/stale'));
  assert.deepEqual(readFileSync(join(repo, '.git/config')), config);
  assert.equal(readFileSync(join(repo, 'dirty'), 'utf8'), 'do not touch');
  assert.equal(await git(repo, 'symbolic-ref', '--short', 'HEAD'), 'main');
  // Multiple remote URLs must still use the first fetch URL, not the last.
  await git(repo, 'config', '--add', 'remote.origin.url', 'git@github.com:owner/unused.git');
  const multiConfig = readFileSync(join(repo, '.git/config'));
  assert.equal((await fetchRemotes(run)).ok, true);
  assert.deepEqual(readFileSync(join(repo, '.git/config')), multiConfig);
  await git(repo, 'config', '--unset-all', 'remote.origin.url');
  await git(repo, 'config', 'remote.origin.url', 'work:owner/repo.git');
  await git(repo, 'config', 'url.git@github.com:.insteadOf', 'work:');
  const aliasConfig = readFileSync(join(repo, '.git/config'));
  assert.equal((await fetchRemotes(run)).ok, true);
  assert.deepEqual(readFileSync(join(repo, '.git/config')), aliasConfig);
  // Exercise production runner on a genuine local remote, with no network.
  await git(repo, 'remote', 'set-url', 'origin', remote);
  assert.equal((await fetchRepository({ gitBinary, repo, env })).ok, true);
});
