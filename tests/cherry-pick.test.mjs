import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { findGit } from '../server-runtime.mjs';
import { cherryPickTrailer, createCherryPickReader } from '../server-graph.mjs';
import { pickedCommit, pagePath, refTickPath, traceGeometry } from '../public/cherry-pick.mjs';

test('only exact, unique full-hash cherry-pick trailers are hints, never proof', () => {
  const hash = 'a'.repeat(40), trailer = `(cherry picked from commit ${hash})`;
  assert.equal(cherryPickTrailer('message\n\n' + trailer + '\n'), hash);
  assert.equal(cherryPickTrailer(trailer + '\n' + trailer), null);
  assert.equal(cherryPickTrailer('(cherry picked from commit abc123)'), null);
  assert.equal(cherryPickTrailer('quoted ' + trailer), null);
  assert.equal(cherryPickTrailer('cherry-pick: some title'), null);
});

test('page decoration requires provenance, keeps merge semantics, and has no metadata heuristic', () => {
  const c = { hash: 'copy', parents: ['base'], authorTime: 1, subject: 'same' };
  assert.equal(pickedCommit(c), false);
  assert.equal(pickedCommit({ ...c, cherryPick: { source: 'source', evidence: 'title' } }), false);
  assert.equal(pickedCommit({ ...c, cherryPick: { source: 'source', evidence: 'reflog+patch' } }), true);
  assert.equal(pickedCommit({ ...c, parents: ['a','b'], cherryPick: { source: 'source', evidence: 'trailer+patch' } }), false);
  assert.equal(pagePath(10,20), 'M 6.5 15 H 10.5 L 13.5 18 V 25 H 6.5 Z');
  assert.equal(refTickPath(10,20,true,true),'M 10 9 L 10 12 M 10 28 L 10 31');
  assert.equal(refTickPath(10,20,false,true),'M -1 20 L 2 20 M 18 20 L 21 20');
  assert.equal(refTickPath(10,20,true,false),'M 10 14 L 10 26');
});

test('hover traces require two actual visible points and transpose with orientation', () => {
  const view = { left: 0, right: 800, top: 0, bottom: 400 };
  const source = { x: 200, y: 100 }, target = { x: 500, y: 220 };
  assert.match(traceGeometry(source,target,view,true), /^M 200\.0 89\.0 C .* 500\.0 208\.0$/);
  assert.match(traceGeometry(source,target,view,true,{source:10,target:6.5}),/^M 200\.0 90\.0 C .* 500\.0 213\.5$/);
  assert.equal(traceGeometry({x:-1,y:100},target,view,true),null);
  assert.equal(traceGeometry(source,{x:900,y:100},view,true),null);
  assert.equal(traceGeometry(null,target,view,true),null);
  assert.equal(traceGeometry(source,source,view,true),null);
  const transposed=traceGeometry({x:100,y:200},{x:220,y:500},{left:0,right:400,top:0,bottom:800},false);
  assert.match(transposed,/^M 89\.0 200\.0 C .* 208\.0 500\.0$/);
});

test('real Git: reflog plus patch validation, ambiguity, trailers, expired logs, outside window and rebase negatives', { timeout: 45000 }, async t => {
  const repo=mkdtempSync(join(tmpdir(),'gitty-cherry-test-')),gitBinary=findGit();
  t.after(()=>{assert.equal(dirname(resolve(repo)),resolve(tmpdir()));assert.ok(basename(repo).startsWith('gitty-cherry-test-'));rmSync(repo,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'};
  const git=(...args)=>execFileSync(gitBinary,['-C',repo,...args],{env,encoding:'utf8',windowsHide:true}).trim();
  const commit=(file,text,subject)=>{writeFileSync(join(repo,file),text);git('add','.');git('commit','-m',subject);return git('rev-parse','HEAD');};
  git('init','-b','main');git('config','user.name','Cherry Test');git('config','user.email','cherry@example.invalid');
  const base=commit('base.txt','base\n','base');
  git('checkout','-b','source');const source=commit('pick.txt','picked patch\n','same title');
  git('checkout','main');const main=commit('work.txt','work\n','unrelated work');
  git('checkout','-b','target');git('cherry-pick',source);const picked=git('rev-parse','HEAD');
  const read=createCherryPickReader();
  const commits=()=>git('log','--all','--format=%x1e%H%x1f%P%x1f%B').split('\x1e').filter(Boolean).map(row=>{
    const [hash,parents,body]=row.split('\x1f');return{hash,parents:parents?parents.split(' '):[],cherryPickHint:cherryPickTrailer(body||'')};
  });
  const options=()=>({gitBinary,repo,env,commits:commits()});
  const first=await read(options());
  assert.deepEqual(first.get(picked),{source,evidence:'reflog+patch'});
  assert.equal(first.has(source),false);
  assert.strictEqual(await read(options()),first,'unchanged history reuses the patch-analysis result');

  // A real rebase preserves the patch and author/time/title, not provenance.
  // It must not acquire a cherry-pick mark just because metadata/patches match.
  git('checkout','-b','rebased-copy',source);
  execFileSync(gitBinary,['-C',repo,'rebase','--onto',main,base],{
    windowsHide:true,encoding:'utf8',env:{...env,GIT_COMMITTER_DATE:'2001-01-01T00:00:00+00:00'},
  });
  const equivalent=git('rev-parse','HEAD');
  const ambiguous=await read(options());assert.equal(ambiguous.has(equivalent),false);
  assert.deepEqual(ambiguous.get(picked),{source:null,evidence:'reflog'});

  git('checkout','-b','target-x',main);git('cherry-pick','-x',source);const pickedX=git('rev-parse','HEAD');
  assert.deepEqual((await read(options())).get(pickedX),{source,evidence:'trailer+patch'});
  git('reflog','expire','--expire=now','--all');
  const expired=await read(options());assert.equal(expired.has(picked),false);assert.equal(expired.has(equivalent),false);
  assert.deepEqual(expired.get(pickedX),{source,evidence:'trailer+patch'});

  const bad=commit('false.txt','NOT the original patch\n',`false trailer\n\n(cherry picked from commit ${source})`);
  assert.equal((await read(options())).has(bad),false,'a copied trailer with a different patch is not evidence');
  const windowOptions=options();windowOptions.commits=windowOptions.commits.filter(c=>c.hash!==source&&c.hash!==equivalent);
  assert.deepEqual((await read(windowOptions)).get(pickedX),{source,evidence:'trailer+patch'},'verify an existing local source outside the 150-commit window without fetching');
  const unavailable=options();unavailable.gitBinary=join(repo,'missing-git.exe');
  assert.equal((await createCherryPickReader()(unavailable)).size,0,'optional provenance failures must not break the graph');
});

test('real Git: a clean cherry-pick matches despite changed unchanged context', { timeout: 30000 }, async t => {
  const repo = mkdtempSync(join(tmpdir(), 'gitty-cherry-context-')), gitBinary = findGit();
  t.after(() => {
    assert.equal(dirname(resolve(repo)), resolve(tmpdir()));
    assert.ok(basename(repo).startsWith('gitty-cherry-context-'));
    rmSync(repo, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  const git = (...args) => execFileSync(gitBinary, ['-C', repo, ...args], { env, encoding: 'utf8', windowsHide: true }).trim();
  const save = (text, message) => {
    writeFileSync(join(repo, 'code.txt'), text);
    git('add', '.'); git('commit', '-m', message); return git('rev-parse', 'HEAD');
  };
  git('init', '-b', 'main'); git('config', 'user.name', 'Cherry Test'); git('config', 'user.email', 'cherry@example.invalid');
  const base = 'header\ncontext original\nspacer one\nspacer two\nold value\nfooter\n';
  save(base, 'base');
  git('checkout', '-b', 'source');
  const source = save(base.replace('old value', 'new value'), 'source edit');
  git('checkout', 'main');
  save(base.replace('context original', 'context changed on target'), 'independent context edit');
  git('cherry-pick', source);
  const picked = git('rev-parse', 'HEAD');
  const patchId = hash => execFileSync(gitBinary, ['patch-id', '--stable'], {
    env, encoding: 'utf8', windowsHide: true,
    input: git('show', '--format=%H', '--no-ext-diff', '--no-textconv', '--no-renames', hash),
  }).trim().split(/\s+/)[0];
  assert.notEqual(patchId(source), patchId(picked), 'default context-sensitive patch-id reproduces the missed match');
  const commits = git('log', '--all', '--format=%H %P').split('\n').map(line => {
    const [hash, ...parents] = line.trim().split(/\s+/); return { hash, parents };
  });
  const result = await createCherryPickReader()({ gitBinary, repo, env, commits });
  assert.deepEqual(result.get(picked), { source, evidence: 'reflog+patch' });
  assert.equal(result.has(source), false, 'patch equality alone never marks the source as a picked commit');
  const hidden = await createCherryPickReader()({ gitBinary, repo, env, commits: commits.filter(c => c.hash !== source) });
  assert.deepEqual(hidden.get(picked), { source: null, evidence: 'reflog' }, 'do not guess an absent source');
});
