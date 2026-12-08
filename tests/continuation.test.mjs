import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ancestorPath,planContinuations,sharedMarkers} from '../public/graph-state.mjs';
const c=(hash,parents=[])=>({hash,parents});
const commits=[c('f',['next']),c('next',['merge']),c('merge',['topic2','local']),c('topic2',['topic']),c('local',['base']),c('topic',['base']),c('base')];
const refs=[{name:'grading',kind:'local',hash:'local',upstream:'origin/grading'},
 {name:'reference',kind:'local',hash:'topic',upstream:'origin/reference'},
 {name:'origin/grading',kind:'remote',hash:'f'},{name:'origin/reference',kind:'remote',hash:'next'}];
test('continuation follows a real second-parent path into the downstream branch',()=>{
 const plan=planContinuations(commits,refs);
 assert.deepEqual(plan.tracks[0].path,['local','merge','next','f']);
 assert.equal(plan.owners.get('merge'),'local');assert.equal(plan.owners.get('next'),'local');assert.equal(plan.owners.get('f'),'local');
 assert.equal(plan.owners.get('topic2'),'topic');assert.equal(plan.owners.has('local'),false);
 assert.deepEqual(plan.shared.get('merge').paths,['origin/grading','origin/reference']);
 assert.deepEqual(plan.shared.get('next').paths,['origin/grading','origin/reference']);
});
test('shared node ownership is independent of ref iteration and commit timestamps',()=>{
 const expected=[...planContinuations(commits,refs).owners].sort();
 assert.deepEqual([...planContinuations([...commits].reverse(),[...refs].reverse()).owners].sort(),expected);
});
test('octopus parents are valid continuations, truncated/unrelated paths are not invented',()=>{
 const nodes=[c('a'),c('b'),c('z'),c('m',['a','b','z'])],map=new Map(nodes.map(n=>[n.hash,n]));
 assert.deepEqual(ancestorPath('z','m',map),['z','m']);assert.deepEqual(ancestorPath('a','b',map),[]);
 assert.deepEqual(ancestorPath('missing','m',map),[]);assert.deepEqual(ancestorPath('a','a',map),['a']);
});
test('diverged and remote-behind refs have no forward continuation ownership',()=>{
 const nodes=[c('base'),c('l',['base']),c('r',['base'])];
 for(const remote of ['r','base']){const plan=planContinuations(nodes,[{name:'local',kind:'local',hash:'l',upstream:'up/topic'},{name:'up/topic',kind:'remote',hash:remote}]);assert.equal(plan.owners.size,0);}
});
test('same-hash branch aliases are shared, but synchronized local/remote pairs alone are not',()=>{
 const node=[c('a')],base=[{kind:'local',name:'main',hash:'a',upstream:'origin/main'},{kind:'remote',name:'origin/main',hash:'a'}];
 assert.equal(planContinuations(node,base).shared.size,0);
 const shared=planContinuations(node,[...base,{kind:'local',name:'alias',hash:'a'},{kind:'remote',name:'origin/HEAD',hash:'a'}]).shared.get('a');
 assert.deepEqual(shared.localRefs,['alias','main']);assert.deepEqual(shared.remoteRefs,['origin/main']);
});

test('shared segment shows one badge at its newest commit; aliases and merge junctions stay visible',()=>{
 const plan=planContinuations(commits,refs);
 assert.deepEqual(sharedMarkers(commits,plan.shared),['merge','next']);
 const alias=planContinuations([c('tip')],[{kind:'local',name:'a',hash:'tip'},{kind:'local',name:'b',hash:'tip'}]);
 assert.deepEqual(sharedMarkers([c('tip')],alias.shared),['tip']);
});
