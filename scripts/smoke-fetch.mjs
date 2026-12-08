// Optional live integration: node scripts/smoke-fetch.mjs --repo=ABSOLUTE_PATH
// Updates remote-tracking refs, like the app. Never edits repository/SSH config.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { findGit } from '../server-runtime.mjs';
const input = process.argv.find(arg => arg.startsWith('--repo='))?.slice(7);
if (!input) throw Error('Explicit --repo=PATH is required (this test performs real fetches).');
const repo = resolve(input), root = resolve(import.meta.dirname, '..'), gitExe = findGit();
const git = (...args) => execFileSync(gitExe, ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8' }).trim();
const configPath = resolve(repo, git('rev-parse', '--git-path', 'config'));
const before = { config: readFileSync(configPath), branch: git('symbolic-ref', '--short', 'HEAD'), status: git('status', '--porcelain=v1') };
const sshPath = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/ssh.exe' : 'ssh';
for (const forceFailure of [true, false]) {
  const scratch = mkdtempSync(join(tmpdir(), 'gitty-live-fetch-'));
  const ready = join(scratch, 'ready.json');
  const child = spawn(process.execPath, [join(root, 'server.mjs'), `--repo=${repo}`], { cwd: root, windowsHide: true,
    env: { ...process.env, PORT: '0', GITTY_DATA_DIR: scratch, GITTY_READY_FILE: ready, GITTY_PARENT_PID: String(process.pid),
      ...(forceFailure ? { GIT_SSH_COMMAND: `"${sshPath}" -o BatchMode=yes -o ConnectTimeout=2 -o HostName=127.0.0.1 -p 1`, GIT_SSH_VARIANT: 'ssh' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  try {
    let connection;
    for (let i = 0; i < 150; i++) { try { connection = JSON.parse(readFileSync(ready)); break; } catch {} if (child.exitCode !== null) throw Error(logs); await delay(100); }
    assert.ok(connection, logs);
    const result = await (await fetch(connection.url + '/api/fetch', { method: 'POST', headers: { 'X-Gitty-Token': connection.token }, signal: AbortSignal.timeout(190000) })).json();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.remotes.find(r => r.remote === 'origin').fallback, forceFailure);
    assert.deepEqual(readFileSync(configPath), before.config);
    assert.equal(git('symbolic-ref', '--short', 'HEAD'), before.branch);
    assert.equal(git('status', '--porcelain=v1'), before.status);
    console.log(JSON.stringify({ scenario: forceFailure ? 'forced SSH connection failure -> real HTTPS' : 'normal SSH', ...result, configUnchanged: true, branchUnchanged: true, worktreeUnchanged: true }, null, 2));
  } finally {
    if (child.exitCode === null) { const exited = new Promise(r => child.once('exit', r)); child.kill(); await exited; }
    assert.equal(dirname(scratch), resolve(tmpdir())); assert.ok(basename(scratch).startsWith('gitty-live-fetch-'));
    rmSync(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}
