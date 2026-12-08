import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { findGit, isAllowedOrigin, parseStatus, parseNumstat } from '../server-runtime.mjs';

test('origin allowlist accepts only this loopback port and desktop origins', () => {
  for (const origin of [undefined, 'http://127.0.0.1:4173', 'http://localhost:4173', 'http://tauri.localhost', 'tauri://localhost']) assert.equal(isAllowedOrigin(origin, 4173), true);
  for (const origin of ['null', 'https://evil.test', 'http://localhost:4174', 'http://localhost:4173.evil.test']) assert.equal(isAllowedOrigin(origin, 4173), false);
});
test('Git discovery supports explicit path and Explorer ProgramFiles fallback', t => {
  assert.equal(findGit({ GITTY_GIT: '/custom/git' }), '/custom/git');
  const root = mkdtempSync(join(tmpdir(), 'gitty-runtime-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('gitty-runtime-test-'));
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(join(root, 'Git', 'cmd'), { recursive: true });
  const exe = join(root, 'Git', 'cmd', 'git.exe');
  writeFileSync(exe, 'fixture');
  assert.equal(findGit({ ProgramFiles: root, PATH: '' }, 'win32'), exe);
});
test('status parser counts rename once and supports Unicode/newlines', () => {
  assert.deepEqual(parseStatus('R  新 文件.txt\0旧 文件.txt\0 M 改动.txt\0?? 新\n文件.txt\0'), { staged: 1, unstaged: 1, untracked: 1 });
  assert.deepEqual(parseStatus('MM both\0UU conflict\0'), { staged: 2, unstaged: 2, untracked: 0 });
  assert.deepEqual(parseStatus(''), { staged: 0, unstaged: 0, untracked: 0 });
});
test('numstat preserves Unicode, tabs, binary files and rename paths', () => {
  assert.deepEqual(parseNumstat('1\t2\t中文\t文件.txt\0-\t-\timage.png\0' + '0\t0\t\0old.txt\0新.txt\0'), [
    { path: '中文\t文件.txt', add: 1, del: 2 },
    { path: 'image.png', add: null, del: null },
    { path: '新.txt', oldPath: 'old.txt', add: 0, del: 0 },
  ]);
});
