import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, watch, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { randomBytes, createHash } from 'node:crypto';
import { findGit, isAllowedOrigin, parseStatus, parseNumstat } from './server-runtime.mjs';
import { createFetchCoordinator, fetchError } from './server-fetch.mjs';
import { createSemanticReader, createCherryPickReader, cherryPickTrailer } from './server-graph.mjs';
const readSemantics = createSemanticReader();
const readCherryPicks = createCherryPickReader();
const remoteSync = new Map();
const fetchRepository = createFetchCoordinator();
const exec = promisify(execFile);
const gitBinary = findGit();
const desktop = !!process.env.GITTY_READY_FILE;
const apiToken = desktop ? randomBytes(32).toString('hex') : '';
const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_OPTIONAL_LOCKS: '0' };
// 雷达窗口：取所有 refs 里最新的 N 个提交。150 条兼顾桌面雷达性能与前端布局/SVG 体积。
const COMMIT_LIMIT = 150;
let root = resolve(process.argv.find((arg) => arg.startsWith('--repo='))?.slice(7) || process.cwd());
const publicDir = join(import.meta.dirname, 'public');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
// 安装版会把 server.mjs 放在只读的安装目录里，最近仓库记录改写到用户数据目录
const DATA_DIR = process.env.GITTY_DATA_DIR || import.meta.dirname;
try { mkdirSync(DATA_DIR, { recursive: true }); } catch { /* 忽略 */ }
const RECENT_FILE = join(DATA_DIR, '.recent-repos.json');
const PANE_FILE = join(DATA_DIR, '.split-repos.json');
function savedPanes() {
  if (!desktop) return {};
  try {
    const saved = JSON.parse(readFileSync(PANE_FILE, 'utf8'));
    return Object.fromEntries(['left', 'right'].filter(p => typeof saved[p] === 'string'
      && existsSync(join(saved[p], '.git'))).map(p => [p, resolve(saved[p])]));
  } catch { return {}; }
}
const initialPanes = savedPanes();
// On upgrade, migrate the previously selected repository instead of showing the installation directory.
const initialRecent = desktop ? readRecent() : [];
root = initialPanes.left || initialRecent[0] || root;
let rightRoot = initialPanes.right || initialRecent.find(repo => repo !== root) || root;
function paneRepo(pane) { return pane === 'right' ? rightRoot : root; }
function persistPanes() {
  if (!desktop) return;
  try { writeFileSync(PANE_FILE, JSON.stringify({ left: root, right: rightRoot }, null, 2)); } catch {}
}

let revision = 0;

function readRecent() {
  try {
    const list = JSON.parse(readFileSync(RECENT_FILE, 'utf8'));
    // 只保留仍然存在的 Git 仓库，避免把应用资源目录之类的无效路径列出来
    return Array.isArray(list)
      ? list.filter((p) => typeof p === 'string' && existsSync(join(p, '.git')))
      : [];
  } catch { return []; }
}
function addRecent(p) {
  try {
    const list = [p, ...readRecent().filter((x) => x !== p)].slice(0, 12);
    writeFileSync(RECENT_FILE, JSON.stringify(list, null, 2));
  } catch { /* 写不了就只用内存里的 */ }
}
// 只有真正打开了一个 Git 仓库才记入最近列表；首次启动的 cwd 可能是应用资源目录
if (existsSync(join(root, '.git'))) addRecent(root);

function readJsonBody(req) {
  return new Promise((resolveBody, reject) => {
    req.setEncoding('utf8');
    let raw = '', failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      raw += chunk;
      if (Buffer.byteLength(raw) > 100_000) {
        failed = true; raw = '';
        reject(new Error('请求内容过大'));
        req.resume();
      }
    });
    req.on('end', () => {
      if (failed) return;
      try { resolveBody(JSON.parse(raw || '{}')); } catch (error) { reject(error); }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('请求已取消')));
  });
}

function json(res, payload) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function git(args, repo = root) {
  // Trust only the repository explicitly selected for this Gitty process.
  // Per-invocation safe.directory also covers demo repos created by another
  // Windows account (Codex's sandbox) without weakening any other repo.
  const { stdout } = await exec(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, ...args], { windowsHide: true, env: gitEnv, timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  return stdout.trimEnd();
}


const runGit = git;
const graphCache = new Map();
async function graph(repo = root) {
  const key = `${repo}\0${revision}`;
  const cached = graphCache.get(key);
  if (cached && Date.now() - cached.time < 1500) return cached.promise;
  const promise = readGraph(repo, revision);
  if (graphCache.size > 8) graphCache.clear();
  graphCache.set(key, { time: Date.now(), promise });
  return promise;
}
async function readGraph(repo, snapshotRevision) {
  const root = repo, revision = snapshotRevision;
  const git = (args) => runGit(args, repo);
  try {
    // 整个 DAG（本地 + 远端引用可达的提交），最新在前，窗口 150 条。
    // 客户端只负责车道/连线；提交归属和 ahead/behind 由 Git 完整历史计算。
    // 作者信息只用于展示；摘取关系另行核对操作记录和稳定补丁 ID。
    const head = await git(['rev-parse', '--verify', 'HEAD']).catch(() => '');
    const raw = await git(['log', '--exclude=refs/stash', '--all', ...(head ? ['HEAD'] : []), `--max-count=${COMMIT_LIMIT}`, '--format=%x1e%H%x1f%P%x1f%ct%x1f%at%x1f%an%x1f%ae%x1f%s%x1f%b']);
    const commits = raw
      ? raw.split('\x1e').filter(Boolean).map((row) => {
          const [hash, parentText, time, authorTime, author, email, subject, body] = row.split('\x1f');
          return {
            hash,
            parents: parentText ? parentText.split(' ') : [],
            time: Number(time),
            authorTime: Number(authorTime),
            author: (author || '').trim(),
            email: (email || '').trim(),
            subject: (subject || '').trim(),
            cherryPickHint: cherryPickTrailer(body || ''),
          };
        })
      : [];
    // 完整 refname 判定本地/远端 —— 本地分支名本身可能含 "/"（如 feature/visual-graph）
    const refRows = (await git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(HEAD)', 'refs/heads', 'refs/remotes']))
      .split('\n').filter(Boolean);
    const refs = refRows.map((line) => {
      const [full, hash, upstream, head] = line.split('\0');
      const kind = full.startsWith('refs/remotes/') ? 'remote' : 'local';
      const name = kind === 'remote' ? full.slice('refs/remotes/'.length) : full.slice('refs/heads/'.length);
      return { name, hash, upstream: upstream || '', kind, current: head.trim() === '*' };
    }).filter((ref) => !(ref.kind === 'remote' && /\/HEAD$/.test(ref.name))); // origin/HEAD 是符号引用，不是分支
    if (head && !refs.some(ref => ref.current)) {
      refs.push({ name: 'HEAD (detached)', hash: head, upstream: '', kind: 'local', current: true });
    }
    const [semantics, cherryPicks] = await Promise.all([
      readSemantics({ gitBinary, repo, refs, commits, env: gitEnv }),
      readCherryPicks({ gitBinary, repo, commits, env: gitEnv }),
    ]);
    for (const commit of commits) {
      delete commit.cherryPickHint;
      if (cherryPicks.has(commit.hash)) commit.cherryPick = cherryPicks.get(commit.hash);
    }
    for (const commit of commits) { commit.local = semantics.local.has(commit.hash); commit.remote = semantics.remote.has(commit.hash); }
    for (const ref of refs) if (ref.kind === 'local') Object.assign(ref, semantics.comparisons.get(ref.name));
    // 工作区状态 + 标签（annotated tag 用 *objectname 取它指向的提交）
    const [statusRaw, tagRaw] = await Promise.all([
      git(['status', '--porcelain=v1', '-z']).catch(() => ''),
      git(['for-each-ref', '--format=%(refname:short)%00%(objecttype)%00%(objectname)%00%(*objectname)', 'refs/tags']).catch(() => ''),
    ]);
    const status = parseStatus(statusRaw);
    const tags = tagRaw
      ? tagRaw.split('\n').filter(Boolean).map((line) => {
          const [name, type, hash, deref] = line.split('\0');
          return { name, hash: type === 'tag' && deref ? deref : hash };
        })
      : [];
    // fs.watch is only an optimization. A content fingerprint also detects updates
    // in linked worktrees, network folders and repositories whose watcher failed.
    const graphKey = createHash('sha256').update(JSON.stringify([commits, refs, tags])).digest('hex');
    return { ok: true, repo: root, commits, refs, tags, status, revision, graphKey, remoteSync: remoteSync.get(repo) || null };
  } catch (error) {
    return { ok: false, error: `无法读取 Git 仓库：${error.message}`, repo: root, revision };
  }
}

const server = createServer((req, res) => {
  handleRequest(req, res).catch(error => {
    console.error(error);
    if (!res.headersSent) { res.writeHead(400, { 'Content-Type': 'application/json' }); }
    if (!res.writableEnded) res.end(JSON.stringify({ ok: false, error: '请求无效' }));
  });
});
async function handleRequest(req, res) {
  const port = server.address()?.port;
  if (!isAllowedOrigin(req.headers.origin, port)
      || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
    res.writeHead(403); res.end('Forbidden origin'); return;
  }
  if (req.headers.origin) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Gitty-Token');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const pane = url.searchParams.get('pane') === 'right' ? 'right' : 'left';
  if (apiToken && url.pathname.startsWith('/api/') && req.headers['x-gitty-token'] !== apiToken) {
    res.writeHead(401); res.end('Unauthorized'); return;
  }
  if (url.pathname.startsWith('/api/')) {
    const method = ['/api/repo', '/api/fetch'].includes(url.pathname) ? 'POST' : 'GET';
    if (req.method !== method) { res.writeHead(405, { Allow: method }); res.end('Method not allowed'); return; }
  }
  if (url.pathname === '/api/graph') {
    // A person opening the diagnostic URL should land on the graph UI.
    if (req.headers.accept?.includes('text/html')) {
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(await graph(paneRepo(pane))));
    return;
  }
  if (url.pathname === '/api/repos' && req.method === 'GET') {
    json(res, { ok: true, current: paneRepo(pane), recent: readRecent() });
    return;
  }
  if (url.pathname === '/api/repo' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const raw = String(body.path || '').trim();
      // 手动输入的 ~ / ~/xxx 展开为用户目录
      if (!raw) throw new Error('请输入仓库路径');
      const expanded = raw === '~' || raw.startsWith('~/') ? join(homedir(), raw.slice(1)) : raw;
      const target = resolve(expanded);
      const { stdout } = await exec(gitBinary, ['-C', target, '-c', `safe.directory=${target}`, 'rev-parse', '--show-toplevel'], { windowsHide: true, env: gitEnv, timeout: 15000 });
      const top = stdout.trim();
      if (!top) throw new Error('不是 git 仓库');
      const selected = resolve(top);
      if (pane === 'right') rightRoot = selected;
      else { root = selected; startWatch(); }
      addRecent(selected);
      persistPanes();
      revision += 1;
      json(res, { ok: true, repo: selected });
    } catch (error) {
      json(res, { ok: false, error: `无法打开仓库：${error.message}` });
    }
    return;
  }
  if (url.pathname === '/api/fetch' && req.method === 'POST') {
    const repo = paneRepo(pane); // A repository switch must not redirect an in-flight fetch.
    try {
      const result = await fetchRepository({ gitBinary, repo, env: gitEnv });
      remoteSync.set(repo, { checkedAt: Date.now(), ok: result.ok,
        lastSuccessAt: result.ok && result.remotes?.some(r => !r.skipped) ? Date.now() : remoteSync.get(repo)?.lastSuccessAt || null,
        error: result.error || '', remotes: result.remotes });
      if (remoteSync.size > 32) remoteSync.delete(remoteSync.keys().next().value);
      revision += 1; // Refresh both panes after a partial or complete fetch.
      json(res, { ...result, repo });
    } catch (error) {
      remoteSync.set(repo, { checkedAt: Date.now(), ok: false, lastSuccessAt: remoteSync.get(repo)?.lastSuccessAt || null, error: fetchError(error) });
      json(res, { ok: false, repo, error: `fetch 失败：${fetchError(error)}` });
    }
    return;
  }
  if (url.pathname.startsWith('/api/commit/')) {
    const hash = decodeURIComponent(url.pathname.slice('/api/commit/'.length));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    if (!/^[0-9a-f]{4,64}$/i.test(hash)) {
      res.end(JSON.stringify({ ok: false, error: '无效的提交 hash' }));
      return;
    }
    try {
      const repo = paneRepo(pane);
      const git = args => runGit(args, repo);
      const meta = await git(['show', '-s', '--format=%H%x00%an%x00%ae%x00%ct%x00%s%x00%b', hash]);
      const [full, author, email, time, subject, body] = meta.split('\0');
      const numstat = await git(['show', '--numstat', '-z', '--format=', hash]).catch(() => '');
      const files = parseNumstat(numstat);
      res.end(JSON.stringify({
        ok: true, hash: full, author, email, time: Number(time),
        subject: (subject || '').trim(), body: (body || '').trim(),
        files: files.slice(0, 60), fileCount: files.length,
      }));
    } catch (error) {
      res.end(JSON.stringify({ ok: false, error: error.message }));
    }
    return;
  }

  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = normalize(join(publicDir, requested));
  const rel = relative(publicDir, file);
  if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  try {
    const contents = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
    res.end(contents);
  } catch { res.writeHead(404); res.end('Not found'); }
}

// 文件监听：切换仓库时重建。linked worktree 的 .git 是文件，退化为非递归监听；
// 轮询始终是兜底。
let watcher = null;
function startWatch() {
  if (watcher) { try { watcher.close(); } catch { /* 忽略 */ } watcher = null; }
  const gitDir = join(root, '.git');
  if (!existsSync(gitDir)) return;
  const onChange = () => { revision += 1; };
  try {
    watcher = watch(gitDir, { recursive: true }, onChange);
  } catch {
    try { watcher = watch(gitDir, onChange); } catch { watcher = null; }
  }
  if (watcher) watcher.on('error', () => { /* 监听失败时靠轮询 */ });
}
startWatch();

const port = Number(process.env.PORT || 4173);
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  if (desktop) writeFileSync(process.env.GITTY_READY_FILE, JSON.stringify({ url, token: apiToken, pid: process.pid }));
  console.log(`Gitty is running at ${url} (repository: ${root}; git: ${gitBinary})`);
});
server.on('error', error => { console.error(error); process.exit(1); });
if (process.env.GITTY_PARENT_PID) {
  const parent = Number(process.env.GITTY_PARENT_PID);
  setInterval(() => {
    try { process.kill(parent, 0); } catch { process.exit(0); }
  }, 3000).unref();
}
