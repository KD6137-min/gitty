// Read-only geometry regression: uses Git history but never fetches or writes to the repository.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from '../.tools/browser/node_modules/playwright/index.mjs';
const root=resolve('.'),out=resolve('artifacts/ref-geometry');mkdirSync(out,{recursive:true});
const repo=process.argv.find(a=>a.startsWith('--repo='))?.slice(7)||root;
const server=spawn(process.execPath,['server.mjs',`--repo=${repo}`],{cwd:root,windowsHide:true,env:{...process.env,PORT:'0',GITTY_DATA_DIR:out,GITTY_READY_FILE:'',GITTY_PARENT_PID:String(process.pid)}});
let browser;
try{
 const url=await new Promise((res,rej)=>{const timer=setTimeout(()=>rej(Error('startup timeout')),15000);server.stdout.on('data',b=>{const m=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);res(m[0]);}});server.once('error',rej);});
 browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:2560,height:315}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(()=>{localStorage.setItem('gitty-auto-fetch','0');document.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.add('tauri','tauri-windows'));});
 await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('public/app.js','utf8')+'\nwindow.__geometry={render,layout,setMode,setOrientation,setFold,data:()=>lastData,L:()=>lastLayout};'}));
 await page.route('**/api/fetch',()=>{throw Error('geometry test must not fetch');});
 await page.goto(url);await page.waitForFunction(()=>window.__geometry?.data()?.ok);
 const actual=await page.evaluate(()=>structuredClone(window.__geometry.data()));
 await page.route('**/api/graph?*',r=>r.fulfill({json:actual}));
 const verify=async()=>page.evaluate(()=>{
   const L=window.__geometry.L(),errors=[];const pos=new Map([...L.nodes,...L.remoteRings].map(n=>[n.hash,n]));
   const commits=new Map(L.commits.map(c=>[c.hash,c]));
   if(document.querySelector('#rebaseLinks,.rebase-link,.rebase-label,.rebase-links'))errors.push('removed rebase/copy annotations returned');
   if(document.querySelector('#panels,.glass'))errors.push('removed difference highlight rectangles returned');
   for(const id of ['frontEdges','frontRemote']){
     const edges=[...document.querySelectorAll(`#${id} [data-parent]`)];
     const keys=new Set();
     for(const e of edges){
       const a=pos.get(e.dataset.parent),b=pos.get(e.dataset.child),key=e.dataset.parent+'>'+e.dataset.child;
       if(keys.has(key))errors.push('duplicate '+id+' '+key);keys.add(key);
       if(!commits.get(e.dataset.child)?.parents.includes(e.dataset.parent))errors.push('not a Git edge '+key);
       if(!a||!b){if(!e.classList.contains('stub'))errors.push('missing endpoint '+key);continue;}
       const start=e.getPointAtLength(0),end=e.getPointAtLength(e.getTotalLength());
       if(Math.hypot(start.x-a.x,start.y-a.y)>.15||Math.hypot(end.x-b.x,end.y-b.y)>.15)errors.push('misplaced endpoint '+key);
     }
     const eligible=id==='frontEdges'?L.localReach:L.remoteReach;
     for(const c of L.commits){if(!eligible.has(c.hash)||!pos.has(c.hash))continue;for(const p of c.parents){if(pos.has(p)&&!keys.has(p+'>'+c.hash))errors.push('missing edge '+id+' '+p+'>'+c.hash);}}
     if(document.querySelector(`#${id} polyline`))errors.push('projected polyline still present');
   }
   // The reported grading branch must stay continuous through both merge parents.
   const route=['4375a8c','cbea9c2','9e620b5','f7f3313'].map(short=>[...pos.keys()].find(hash=>hash.startsWith(short)));
   if(route.every(Boolean) && L.continuation.tracks.some(t => t.path[0] === route[0] && t.path.at(-1) === route.at(-1))){
     const axis=document.documentElement.dataset.orient==='v'?'x':'y';
     if(route.some(hash=>Math.abs(pos.get(hash)[axis]-pos.get(route[0])[axis])>.1))errors.push('grading continuation changes lanes');
     for(const hash of route.slice(1,3))if(!document.querySelector(`#sharedNodes .shared-node[data-hash="${hash}"]`))errors.push('missing shared marker '+hash);
   }
   const marked=new Set();
   for(const badge of document.querySelectorAll('#sharedNodes .shared-node')){
     const hash=badge.dataset.hash,point=pos.get(hash);
     if(marked.has(hash)||!point||!L.continuation.shared.has(hash))errors.push('invalid shared badge '+hash);
     if(point&&(Math.abs(+badge.getAttribute('x')-point.x-11)>.15||Math.abs(+badge.getAttribute('y')-point.y+8)>.15))errors.push('shared badge overlaps lane '+hash);
     marked.add(hash);
   }
   for(const c of L.commits){
     if(!pos.has(c.hash)||c.parents.length<2)continue;
     if(document.querySelectorAll(`#frontDots .merge-node[data-hash="${c.hash}"],#rings .merge-node[data-hash="${c.hash}"]`).length!==1)errors.push('missing/duplicate merge diamond '+c.hash);
   }
   // Different branches meeting at a real merge may not masquerade as one straight lane.
   for(const c of L.commits){
     if(c.parents.length<2 || !L.laneOf.has(c.hash))continue;
     for(const p of c.parents){
       if(!L.laneOf.has(p)||L.chainOf.get(c.hash)===L.chainOf.get(p))continue;
       if(L.laneOf.get(c.hash)===L.laneOf.get(p))errors.push('cross-chain merge shares lane '+p.slice(0,7)+' -> '+c.hash.slice(0,7));
     }
   }
   const labels=[...document.querySelectorAll('#chips text.chip[data-hash]')].filter(e=>e.getBoundingClientRect().width);
   if(document.documentElement.dataset.orient==='h')for(let i=0;i<labels.length;i++)for(let j=i+1;j<labels.length;j++){
     const a=labels[i].getBoundingClientRect(),b=labels[j].getBoundingClientRect();
     if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>2 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1.5)
       errors.push('horizontal labels overlap '+labels[i].dataset.hash.slice(0,7)+' '+labels[j].dataset.hash.slice(0,7));
   }
   for(const label of labels){
    const hash=label.dataset.hash;if(!hash)continue;
    const clone=label.cloneNode(true);clone.querySelectorAll('title').forEach(e=>e.remove());
    if(!label.querySelector('title')?.textContent.includes(hash))errors.push('missing tooltip hash '+hash);
    if(clone.querySelector('.ref-hash'))errors.push('visible hash '+hash);
    if([0x2191,0x2193].some(code=>clone.textContent.includes(String.fromCodePoint(code)))||clone.textContent.includes(String.fromCodePoint(0x5df2,0x540c,0x6b65)))errors.push('visible sync suffix '+hash);
   }
   const visible = new Set(labels.map(l=>l.dataset.hash).filter(Boolean));
   const ticks = [...document.querySelectorAll('#chips .ref-tip')];
   if(ticks.length !== visible.size)errors.push('tick count must match visible ref tips');
   for(const tick of ticks){
     const point = pos.get(tick.dataset.hash), a = tick.getPointAtLength(0), b = tick.getPointAtLength(tick.getTotalLength());
     if(!point || !visible.has(tick.dataset.hash) || Math.hypot((a.x+b.x)/2-point.x,(a.y+b.y)/2-point.y)>.15)errors.push('tick not at real tip '+tick.dataset.hash);
     const horizontal = document.documentElement.dataset.orient !== 'v';
     const expectedLength = L.picks.has(tick.dataset.hash) ? 6 : 12;
     if(Math.abs(tick.getTotalLength()-expectedLength)>.15 || (horizontal?Math.abs(a.x-b.x):Math.abs(a.y-b.y))>.15)errors.push('wrong tick geometry');
   }
   if(document.querySelector('#chips .ref-anchor,#chips .ref-leader,#chips .ref-hash'))errors.push('unwanted label decoration');
   return {errors,edges:document.querySelectorAll('#frontRemote [data-parent]').length,labels:labels.length,lanes:Math.max(...L.laneOfChain.values())+1,laneSize:L.laneSize,viewportH:L.viewportH,svgH:L.svgH};
 });
 const results=[];
 for(const orient of ['h','v'])for(const fold of [false,true])for(const mode of ['local','remote']){
   await page.setViewportSize(orient==='h'?{width:2560,height:315}:{width:420,height:1000});
   await page.evaluate(({orient,fold,mode})=>{window.__geometry.setOrientation(orient);window.__geometry.setFold(fold);window.__geometry.setMode(mode);},{orient,fold,mode});await delay(100);
   const result=await verify();assert.deepEqual(result.errors,[],JSON.stringify({orient,fold,mode}));results.push({orient,fold,mode,...result});
   if(orient==='h' && result.lanes>1 && (result.lanes-1)*24 <= result.viewportH-88) assert.ok(result.svgH <= result.viewportH+.1, 'avoidable vertical scroll '+JSON.stringify(result));
   if(orient==='h'&&!fold)await page.screenshot({path:join(out,`actual-${mode}.png`)});
 }
 // Minimal toolbar: hints and legend no longer take permanent space.
 assert.equal(await page.locator('#graph-key, #fetch, #auto, .shortcuts').count(), 0);
 // Merge second parent is published via a different remote; remote tips share
 // ancestry but must never project that ancestry onto each other's lanes.
 const fixture={ok:true,repo:'geometry-fixture',tags:[],status:{},commits:[
   {hash:'remote-tip',parents:['remote-merge'],time:9},{hash:'remote-merge',parents:['remote-topic','merge'],time:8},
   {hash:'remote-topic',parents:['topic'],time:7},{hash:'merge',parents:['dev-tip','topic'],time:6},
   {hash:'topic',parents:['dev-tip'],time:5},{hash:'dev-tip',parents:['upstream-dev','side'],time:4},
   {hash:'side',parents:['base'],time:3},{hash:'upstream-dev',parents:['base'],time:2},{hash:'base',parents:[],time:1}],
 refs:[{name:'dev',hash:'dev-tip',kind:'local',upstream:'origin/dev',ahead:2,behind:0},
 {name:'topic/long-name',hash:'topic',kind:'local',upstream:'origin/topic/long-name',ahead:0,behind:1},
 {name:'grading',hash:'merge',kind:'local',upstream:'origin/grading',ahead:0,behind:3},
 {name:'origin/dev',hash:'upstream-dev',kind:'remote'},
 {name:'origin/topic/long-name',hash:'remote-topic',kind:'remote'},{name:'origin/grading',hash:'remote-tip',kind:'remote'}]};
 await page.unroute('**/api/graph?*');await page.route('**/api/graph?*',r=>r.fulfill({json:fixture}));
 for(const orient of ['h','v'])for(const mode of ['local','remote']){
   await page.evaluate(({fixture,orient,mode})=>{window.__geometry.render(fixture);window.__geometry.setOrientation(orient);window.__geometry.setMode(mode);},{fixture,orient,mode});await delay(80);
   assert.deepEqual((await verify()).errors,[],`fixture ${orient} ${mode}`);
   const routeCheck=await page.evaluate(()=>{const L=window.__geometry.L(),path=['merge','remote-merge','remote-tip'];const axis=document.documentElement.dataset.orient==='v'?'x':'y';return path.map(hash=>L.laneOf.has(hash)?L.pt(hash)[axis]:null);});
   assert.ok(routeCheck.every(n=>n!==null&&Math.abs(n-routeCheck[0])<.1),`fixture tracked continuation changed lanes ${routeCheck}`);
   const text=await page.locator(`#chips text.chip-${mode}[data-hash="${mode==='local'?'dev-tip':'upstream-dev'}"]`).evaluate(e=>{const c=e.cloneNode(true);c.querySelectorAll('title').forEach(t=>t.remove());return c.textContent;});
   assert.ok(!text.includes(mode==='local'?'dev-tip':'upstrea'),text);
 }
 // Synchronized refs still have no difference frames or differing-tip hash suffix.
 fixture.refs=fixture.refs.filter(r=>r.kind==='local').flatMap(l=>[{...l,ahead:0,behind:0},{name:l.upstream,hash:l.hash,kind:'remote'}]);
 await page.evaluate(f=>window.__geometry.render(f),fixture);await delay(50);
 assert.equal(await page.locator('#panels,.glass').count(),0);
 assert.equal(await page.locator('#chips .ref-hash').count(),0);
 assert.deepEqual(errors,[]);writeFileSync(join(out,'results.json'),JSON.stringify(results,null,2));
 console.log('Ref/edge geometry passed: real history in both orientations, both fold modes, both views; merge/shared ancestry fixture; synchronized refs.');
}finally{await browser?.close();server.kill();}
