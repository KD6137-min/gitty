import { existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';

// Explorer-launched apps do not necessarily inherit the terminal's Git PATH.
export function findGit(env = process.env, platform = process.platform) {
  if (env.GITTY_GIT) return env.GITTY_GIT;
  const dirs = (env.PATH || env.Path || '').split(delimiter).filter(Boolean);
  const exe = platform === 'win32' ? 'git.exe' : 'git';
  const candidates = dirs.map(dir => join(dir.replace(/^"|"$/g, ''), exe));
  if (platform === 'win32') {
    for (const base of [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']]) {
      if (base) candidates.push(join(base, 'Git', 'cmd', exe));
    }
    if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', exe));
  }
  return candidates.find(existsSync) || exe;
}

export function isAllowedOrigin(origin, port) {
  return !origin || [`http://127.0.0.1:${port}`, `http://localhost:${port}`,
    'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'].includes(origin);
}

// NUL-delimited porcelain handles spaces, Chinese names and rename source paths.
export function parseStatus(raw) {
  let staged = 0, unstaged = 0, untracked = 0;
  const entries = raw.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const line = entries[i];
    if (!line || line.startsWith('##')) continue;
    const x = line[0], y = line[1];
    if (x === '?' && y === '?') { untracked++; continue; }
    if (x !== ' ' && x !== '?') staged++;
    if (y !== ' ' && y !== '?') unstaged++;
    if ('RC'.includes(x) || 'RC'.includes(y)) i++;
  }
  return { staged, unstaged, untracked };
}

export function parseNumstat(raw) {
  const entries = raw.split('\0'), files = [];
  for (let i = 0; i < entries.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(entries[i]);
    if (!match) continue;
    let path = match[3], oldPath;
    if (!path) { oldPath = entries[++i]; path = entries[++i]; }
    if (!path) continue;
    files.push({ path, ...(oldPath ? { oldPath } : {}),
      add: match[1] === '-' ? null : Number(match[1]),
      del: match[2] === '-' ? null : Number(match[2]) });
  }
  return files;
}
