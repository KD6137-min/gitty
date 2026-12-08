import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { findGit } from '../server-runtime.mjs';
import { createSemanticReader } from '../server-graph.mjs';
import { ancestry, membership, compareBranch, branchSummary } from '../public/graph-state.mjs';
const commit = (hash, parents = []) => ({ hash, parents });

test('all-parent ancestry covers second and octopus parents, not siblings', () => {
  const commits = [commit('b'), commit('l',['b']), commit('r',['b']), commit('third',['b']), commit('m',['r','l','third']), commit('unpushed',['b'])];
  const map = new Map(commits.map(c=>[c.hash,c]));
  assert.deepEqual([...ancestry(['m'],map).hashes].sort(), ['b','l','m','r','third']);
  assert.deepEqual(compareBranch({hash:'l'}, {hash:'m'}, map), {ahead:0,behind:3});
  assert.deepEqual(compareBranch({hash:'unpushed'}, {hash:'m'}, map), {ahead:1,behind:4});
});

test('truncated windows never fabricate exact divergence; authoritative Git counts win', () => {
  const map = new Map([['l',commit('l',['missing'])],['r',commit('r',['missing'])]]);
  assert.deepEqual(compareBranch({hash:'l'}, {hash:'r'}, map), {ahead:null,behind:null});
  assert.deepEqual(compareBranch({hash:'l',ahead:0,behind:200}, {hash:'r'}, map), {ahead:0,behind:200});
  assert.deepEqual(compareBranch({hash:'l',ahead:0,behind:200}, null, map), {ahead:null,behind:null});
});

test('published membership does not require upstream or a remote tip in the viewport', () => {
  const commits = [{...commit('l',['offscreen']),local:true,remote:true},{...commit('u',['offscreen']),local:true,remote:false}];
  const refs=[{name:'alias',hash:'l',kind:'local',upstream:''},{name:'origin/topic',hash:'far-away',kind:'remote'}];
  assert.deepEqual([...membership(commits,refs,'remote')],['l']);
  assert.equal(branchSummary(refs[0]),'未设置上游');
  assert.equal(branchSummary({upstream:'origin/topic',ahead:0,behind:5}),'↓5');
  assert.equal(branchSummary({upstream:'origin/topic',ahead:2,behind:3}),'↑2 ↓3');
  assert.equal(branchSummary({upstream:'origin/topic',ahead:0,behind:0}),'已同步');
  assert.equal(branchSummary({upstream:'origin/topic',tracking:'gone'}),'上游已不存在');
});

test('real Git complete-history semantics survive viewport limits, aliases and remote force updates', async t => {
  const repo=mkdtempSync(join(tmpdir(),'gitty-semantics-'));
  t.after(()=>{assert.equal(dirname(resolve(repo)),resolve(tmpdir()));assert.ok(basename(repo).startsWith('gitty-semantics-'));rmSync(repo,{recursive:true,force:true,maxRetries:8,retryDelay:150});});
  const gitBinary=findGit(),env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(repo,'absent'),GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'test@example.invalid'};
  const git=(args,input)=>execFileSync(gitBinary,['-C',repo,...args],{input,env,encoding:'utf8',windowsHide:true}).trim();
  git(['init','-b','main']); const tree=git(['hash-object','-t','tree','--stdin'],'');
  const make=(name,parents=[])=>git(['commit-tree',tree,...parents.flatMap(p=>['-p',p]),'-m',name]);
  const base=make('base'),left=make('local1',[base]),local=make('local2',[left]),right=make('remote1',[base]),r2=make('remote2',[right]),merge=make('merge second parent',[r2,local]),tip=make('remote update',[merge]),unpushed=make('not pushed',[base]);
  const refs=[{name:'topic',kind:'local',hash:local,upstream:'origin/topic'},{name:'alias',kind:'local',hash:local,upstream:''},{name:'work',kind:'local',hash:unpushed,upstream:''},{name:'origin/topic',kind:'remote',hash:tip,upstream:''}];
  const commits=[commit(local,[left]),commit(unpushed,[base])]; // Both remote tip and connecting history are offscreen.
  const read=createSemanticReader(),options={repo,gitBinary,env,refs,commits};
  const first=read(options);assert.equal(first,read(options),'same snapshot coalesces');
  const result=await first;
  assert.deepEqual([...result.remote],[local]);assert.ok(result.local.has(unpushed));
  assert.deepEqual(result.comparisons.get('topic'),{ahead:0,behind:4,tracking:'tracked'});
  assert.deepEqual(result.comparisons.get('alias'),{ahead:null,behind:null,tracking:'none'});
  const forceRefs=refs.map(r=>r.kind==='remote'?{...r,hash:r2}:r);
  const after=await read({...options,refs:forceRefs});
  assert.equal(after.remote.has(local),false,'removed ancestry must lose its ring');
  assert.deepEqual(after.comparisons.get('topic'),{ahead:2,behind:2,tracking:'tracked'});
  const gone=await read({...options,refs:refs.filter(r=>r.kind!=='remote')});
  assert.equal(gone.remote.size,0);assert.equal(gone.comparisons.get('topic').tracking,'gone');
});
