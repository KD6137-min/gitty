import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export const FETCH_TIMEOUT_MS = 180_000;

// Only map known public GitHub endpoints. SSH aliases/custom servers may name a
// different repository or require a different HTTPS path; never guess those.
export function githubHttpsUrl(value) {
  let host, port = '', path;
  const scp = /^git@(github\.com|ssh\.github\.com):(.+)$/i.exec(value);
  if (scp) [, host, path] = scp;
  else {
    try {
      const url = new URL(value);
      if (url.protocol !== 'ssh:' || url.username !== 'git' || url.password || url.search || url.hash) return null;
      host = url.hostname; port = url.port; path = url.pathname.slice(1);
    } catch { return null; }
  }
  host = host.toLowerCase();
  if (!((host === 'github.com' && (!port || port === '22')) ||
        (host === 'ssh.github.com' && (!port || port === '443')))) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(path)) return null;
  return `https://github.com/${path}`;
}

export function isSshTransportFailure(error) {
  const text = String(error.stderr || '');
  // Do not bypass trust failures, ref/lock/disk failures or a submodule failure.
  if (/host key verification failed|remote host identification has changed|offending .* key|cannot lock ref|unable to create .*lock|no space left|disk full|index-pack failed|Fetching submodule|Errors during submodule fetch/i.test(text)) return false;
  return /permission denied \([^)]*(?:publickey|password|keyboard-interactive)[^)]*\)|connection (?:closed|reset|refused|timed out)|operation timed out|could not resolve hostname|network is unreachable|no route to host|kex_exchange_identification|ssh_exchange_identification|no supported authentication methods available/i.test(text);
}

export function fetchError(error) {
  // execFile's message includes the command (possibly credential-bearing URLs).
  // Prefer stderr, redact URL credentials/queries and common token formats.
  const text = error.stderr || (error.killed ? '操作超时；未自动重试无法确认原因的超时。' : error.message) || 'Git 执行失败';
  return String(text)
    .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[redacted]@')
    .replace(/(https?:\/\/[^\s?#'"<>]+)[?#][^\s'"<>]*/gi, '$1?[redacted]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[redacted]')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 2000);
}

// Injectable runner keeps policy tests offline; production uses real git below.
export async function fetchRemotes(run) {
  const results = [];
  const names = (await run(['remote'])).trim().split(/\r?\n/).filter(Boolean);
  let attempts = 0;
  async function optional(args) {
    try { return (await run(args)).trim(); }
    catch (error) { if (error.code === 1) return ''; throw error; }
  }
  for (const remote of names) {
    const result = { remote, ok: false, fallback: false };
    results.push(result);
    try {
      const skip = await optional(['config', '--type=bool', '--get', `remote.${remote}.skipFetchAll`]);
      const legacySkip = await optional(['config', '--type=bool', '--get', `remote.${remote}.skipDefaultUpdate`]);
      if (skip === 'true' || legacySkip === 'true') {
        Object.assign(result, { ok: true, skipped: true }); continue;
      }
      const url = (await run(['remote', 'get-url', '--', remote])).trim();
      const https = githubHttpsUrl(url);
      result.transport = /^(?:ssh:\/\/|[^/\s]+@[^/\s]+:)/i.test(url) ? 'ssh' : /^https:\/\//i.test(url) ? 'https' : 'other';
      const fetchArgs = () => ['fetch', '--no-all', '--prune', ...(attempts++ ? ['--append'] : []), '--', remote];
      try {
        await run(fetchArgs(), 90_000);
        result.ok = true;
      } catch (error) {
        result.error = fetchError(error);
        if (!https || !isSshTransportFailure(error)) continue;
        result.sshError = result.error;
        // Use an exact, per-command URL rewrite, retaining the named remote's
        // refspecs, pruning, tags and other options. Never write .git/config.
        const raw = (await run(['config', '--get-all', `remote.${remote}.url`])).trim().split(/\r?\n/)[0];
        const overrides = [...new Set([raw, url])].flatMap(from => ['-c', `url.${https}.insteadOf=${from}`]);
        const rewritten = (await run([...overrides, 'remote', 'get-url', '--', remote])).trim();
        if (rewritten !== https) {
          result.error += '\nHTTPS 回退未执行：现有 URL 重写规则冲突。'; continue;
        }
        result.fallback = true;
        try {
          await run([...overrides, ...fetchArgs()], 90_000);
          Object.assign(result, { ok: true, transport: 'https' });
          delete result.error;
        } catch (httpsError) {
          result.httpsError = fetchError(httpsError);
          result.error = `SSH：${result.sshError}\nHTTPS：${result.httpsError}`;
        }
      }
    } catch (error) { result.error = fetchError(error); }
  }
  const failed = results.filter(result => !result.ok);
  return { ok: failed.length === 0, remotes: results,
    ...(failed.length ? { error: failed.map(result => `${result.remote} fetch 失败：${result.error}`).join('\n') } : {}) };
}

export async function fetchRepository({ gitBinary, repo, env = process.env }) {
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  const effectiveEnv = { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', LANG: 'C' };
  const run = async (args, timeout = 15_000) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Fetch 总时限已到（180 秒）');
    const { stdout } = await exec(gitBinary, ['-C', repo, '-c', `safe.directory=${repo}`, ...args], {
      windowsHide: true, timeout: Math.min(timeout, remaining), maxBuffer: 8 * 1024 * 1024,
      env: effectiveEnv,
    });
    return stdout;
  };
  // Bound the standard OpenSSH connection phase so a black-holed port produces
  // a recognizable SSH error, not an ambiguous whole-process timeout. Honor
  // explicit user SSH commands/clients rather than appending incompatible flags.
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && (!env.GIT_SSH_VARIANT || env.GIT_SSH_VARIANT === 'ssh')) {
    let configured = '';
    try { configured = (await run(['config', '--get', 'core.sshCommand'])).trim(); }
    catch (error) { if (error.code !== 1) throw error; }
    if (!configured) effectiveEnv.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o ConnectTimeout=15';
  }
  return fetchRemotes(run);
}

export function createFetchCoordinator(fetcher = fetchRepository) {
  const active = new Map();
  return options => {
    if (!active.has(options.repo)) {
      const promise = Promise.resolve().then(() => fetcher(options)).finally(() => active.delete(options.repo));
      active.set(options.repo, promise);
    }
    return active.get(options.repo);
  };
}
