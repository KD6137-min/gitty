import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
const exec = promisify(execFile);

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
