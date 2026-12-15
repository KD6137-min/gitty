import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
const exec = promisify(execFile);

// A matching title/author is NOT provenance. Only an actual cherry-pick reflog
// action or a patch-verified -x trailer may mark a commit as a picked copy.
export function cherryPickTrailer(body = '') {
  const matches = [...body.matchAll(/^\(cherry picked from commit ([a-f0-9]{40}|[a-f0-9]{64})\)$/gm)];
  return matches.length === 1 ? matches[0][1] : null;
}

function stablePatchIds({ gitBinary, repo, env, hashes }) {
  if (!hashes.length) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    const show = spawn(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, 'log', '--no-walk', '--stdin',
      '-p', '--unified=0', '--inter-hunk-context=0', '--format=%H', '--binary', '--no-ext-diff', '--no-textconv', '--no-renames'],
    { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const ids = spawn(gitBinary, ['patch-id', '--stable'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '', finished = 0, failed = false;
    const stop = error => {
      if (failed) return;
      failed = true; clearTimeout(timer); show.kill(); ids.kill(); reject(error);
    };
    const timer = setTimeout(() => stop(new Error('摘取补丁校验超时')), 20000);
    for (const child of [show, ids]) {
      child.once('error', stop);
      child.stderr.on('data', b => { errors = (errors + b).slice(-4000); });
      child.stdin.on('error', () => {});
      child.once('close', code => {
        if (failed) return;
        if (code !== 0) { stop(new Error(errors || '无法校验摘取补丁')); return; }
        if (++finished !== 2) return;
        clearTimeout(timer);
        resolve(new Map(output.trim().split('\n').filter(Boolean).map(line => {
          const [patch, hash] = line.trim().split(/\s+/); return [hash, patch];
        })));
      });
    }
    ids.stdout.on('data', b => { output += b; });
    show.stdout.pipe(ids.stdin);
    show.stdin.end(hashes.join('\n') + '\n');
  });
}

export function createCherryPickReader() {
  const cache = new Map();
  return async function read({ gitBinary, repo, env, commits }) {
    if (!commits.length) return new Map();
    const visible = new Map(commits.map(c => [c.hash, c]));
    const picked = new Set();
    const run = args => exec(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, ...args],
      { env, windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
    // Reflogs are local and can expire. Their absence must never break the graph
    // or turn metadata-equivalent rebases into cherry-picks.
    const reflog = await run(['reflog', 'show', '--all', '-n', '4096', '--format=%H%x09%gs']).catch(() => ({ stdout: '' }));
    for (const line of reflog.stdout.split('\n')) {
      const [hash, action = ''] = line.split('\t');
      if (visible.has(hash) && /^cherry-pick(?: \(.*\))?:/.test(action)) picked.add(hash);
    }
    const candidates = commits.filter(c => c.parents.length <= 1 && (picked.has(c.hash) || c.cherryPickHint));
    if (!candidates.length) return new Map();
    const key = JSON.stringify([repo, commits.map(c => [c.hash, c.cherryPickHint]), [...picked].sort()]);
    if (cache.has(key)) return cache.get(key);
    const promise = (async () => {
      const result = new Map();
      for (const c of candidates) if (picked.has(c.hash)) result.set(c.hash, { source: null, evidence: 'reflog' });
      const hints = new Set(candidates.map(c => c.cherryPickHint).filter(h => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(h || '')));
      const validHints = new Set();
      for (const hash of hints) {
        if (visible.has(hash) || await run(['cat-file', '-e', hash + '^{commit}']).then(() => true, () => false)) validHints.add(hash);
      }
      // Compare actual edits, not unchanged neighbouring lines: a clean pick
      // onto a different base may change those lines and the default patch-id.
      // Still require operation evidence and a unique match; never infer picks
      // from matching messages or draw a made-up Git parent edge.
      const hashes = [...new Set([...commits.filter(c => c.parents.length <= 1).map(c => c.hash), ...validHints])];
      let ids;
      try { ids = await stablePatchIds({ gitBinary, repo, env, hashes }); }
      catch { cache.delete(key); return result; } // Best-effort decoration, never hide real Git edges.
      for (const c of candidates) {
        const patch = ids.get(c.hash); if (!patch) continue;
        const hint = c.cherryPickHint;
        if (hint && hint !== c.hash && validHints.has(hint) && ids.get(hint) === patch) {
          result.set(c.hash, { source: hint, evidence: 'trailer+patch' }); continue;
        }
        if (!picked.has(c.hash)) continue;
        // A unique equivalent visible commit is a source *match*, not an
        // invented Git parent. Ambiguous matches deliberately remain unknown.
        const matches = hashes.filter(h => h !== c.hash && visible.has(h) && ids.get(h) === patch);
        if (matches.length === 1) result.set(c.hash, { source: matches[0], evidence: 'reflog+patch' });
      }
      return result;
    })();
    cache.set(key, promise);
    promise.catch(() => cache.delete(key));
    while (cache.size > 8) cache.delete(cache.keys().next().value);
    return promise;
  };
}

// Walk Git's complete DAG, keeping only displayed hashes. Streaming avoids
// buffering an entire large history; stdin avoids Windows command-line limits.
export function reachableVisible({ gitBinary, repo, env, tips, visible }) {
  const wanted = new Set(visible);
  if (!tips.length || !wanted.size) return Promise.resolve(new Set());
  return new Promise((resolve, reject) => {
    const child = spawn(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, 'rev-list', '--stdin'], {
      env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const found = new Set(); let stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 20000);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', hash => { if (wanted.has(hash)) found.add(hash); });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
    child.stdin.on('error', () => {}); // A failing child may close stdin first.
    child.once('error', error => { clearTimeout(timer); lines.close(); reject(error); });
    child.once('close', code => {
      clearTimeout(timer); lines.close();
      if (code === 0 && !timedOut) resolve(found);
      else reject(new Error(timedOut ? '提交历史分析超时，未更新显示状态' : stderr || '无法读取完整提交历史'));
    });
    child.stdin.end([...new Set(tips)].join('\n') + '\n');
  });
}

export function createSemanticReader() {
  const cache = new Map();
  return function read(options) {
    const { gitBinary, repo, refs, commits, env } = options;
    const key = JSON.stringify([repo, refs, commits.map(c => c.hash)]);
    if (cache.has(key)) return cache.get(key);
    const promise = (async () => {
      const visible = commits.map(c => c.hash);
      const locals = refs.filter(r => r.kind === 'local');
      const remotes = refs.filter(r => r.kind === 'remote');
      const localTask = reachableVisible({ gitBinary, repo, env, visible, tips: locals.map(r => r.hash) });
      const remoteTask = reachableVisible({ gitBinary, repo, env, visible, tips: remotes.map(r => r.hash) });
      const comparisons = new Map();
      const compare = async head => {
        const upstream = remotes.find(r => r.name === head.upstream);
        if (!upstream) { comparisons.set(head.name, { ahead: null, behind: null, tracking: head.upstream ? 'gone' : 'none' }); return; }
        const { stdout } = await exec(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, 'rev-list', '--left-right', '--count', `${head.hash}...${upstream.hash}`], {
          env, windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024,
        });
        const [ahead, behind] = stdout.trim().split(/\s+/).map(Number);
        if (!Number.isInteger(ahead) || !Number.isInteger(behind)) throw new Error('无效的 Git ahead/behind 结果');
        comparisons.set(head.name, { ahead, behind, tracking: 'tracked' });
      };
      // Limit concurrent Git children when many local branches exist.
      let next = 0;
      const workers = Array.from({ length: Math.min(4, locals.length) }, async () => {
        while (next < locals.length) await compare(locals[next++]);
      });
      const [local, remote] = await Promise.all([localTask, remoteTask, ...workers]);
      return { local, remote, comparisons };
    })();
    cache.set(key, promise);
    promise.catch(() => cache.delete(key));
    while (cache.size > 8) cache.delete(cache.keys().next().value);
    return promise;
  };
}
