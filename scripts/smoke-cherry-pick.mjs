// Read-only UI regression. All graph/fetch responses are fixtures; source repos
// are never changed, fetched, rebased or cherry-picked by this script.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from '../.tools/browser/node_modules/playwright/index.mjs';
const root=resolve('.'),scratch=mkdtempSync(join(tmpdir(),'gitty-pick-ui-')),out=resolve('artifacts/smoke');
mkdirSync(out,{recursive:true});
const server=spawn(process.execPath,['server.mjs',`--repo=${root}`],{cwd:root,windowsHide:true,
  env:{...process.env,PORT:'0',GITTY_DATA_DIR:scratch,GITTY_READY_FILE:'',GITTY_PARENT_PID:String(process.pid)}});
const c=(hash,parents,time,extra={})=>({hash,parents,time,authorTime:1,author:'T',email:'t@x',subject:'same metadata',local:true,remote:true,...extra});
const fixture={ok:true,repo:'verified-pick-fixture',graphKey:'pick-fixture',status:{},tags:[],commits:[
  c('base',[],0),c('source',['base'],1),c('work',['base'],2),
  c('pick',['work'],3,{cherryPick:{source:'source',evidence:'reflog+patch'}}),
  c('unknown',['work'],4,{cherryPick:{source:null,evidence:'reflog'}}),
  c('remote-pick',['work'],5,{local:false,cherryPick:{source:'source',evidence:'trailer+patch'}}),
  c('merge',['pick','source'],6),
],refs:[{name:'main',kind:'local',hash:'merge',current:true},{name:'source',kind:'local',hash:'source'},
  {name:'work/picked',kind:'local',hash:'pick'},{name:'unknown',kind:'local',hash:'unknown'},
  {name:'origin/main',kind:'remote',hash:'merge'},{name:'origin/remote-pick',kind:'remote',hash:'remote-pick'},
  {name:'origin/picked',kind:'remote',hash:'pick'}]};
let browser, graphFixture=fixture;
try {
  const url=await new Promise((yes,no)=>{const timer=setTimeout(()=>no(Error('Server startup timeout')),10000);
    server.stdout.on('data',b=>{const m=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);yes(m[0]);}});server.once('error',no);});
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1600,height:420}}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(()=>localStorage.setItem('gitty-auto-fetch','0'));
  await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('public/app.js','utf8')+
    '\nwindow.__pickTest={render,L:()=>lastLayout,data:()=>lastData,setFold};'}));
  await page.route('**/api/graph?*',r=>r.fulfill({json:graphFixture}));
  await page.route('**/api/fetch?*',r=>r.fulfill({json:{ok:true,remotes:[]}}));
  await page.goto(url);await page.waitForFunction(()=>window.__pickTest?.L());
  for(const style of ['default','bauhaus'])for(const orient of ['h','v'])for(const fold of [false,true])for(const mode of ['local','remote']) {
    await page.setViewportSize(orient==='h'?{width:1600,height:420}:{width:640,height:1200});
    await page.evaluate(({style,orient,fold,mode})=>{window.__gittySetStyle(style);window.__gittySetOrientation(orient);window.__pickTest.setFold(fold);document.querySelector(`#mode-toggle [data-mode="${mode}"]`).click();},{style,orient,fold,mode});
    await page.waitForTimeout(60);
    const state=await page.evaluate(mode=>{
      const L=window.__pickTest.L(),root=mode==='local'?'#frontDots':'#rings';
      const pick=document.querySelector(root+' .cherry-node[data-hash="pick"]');
      const remote=document.querySelector('#rings .cherry-node[data-hash="remote-pick"]');
      const source=L.chainColorOf('source'),ring=document.querySelector('#rings .remote-ring[data-hash="pick"]');
      const normalise=color=>{const el=document.createElement('i');el.style.color=color;return el.style.color;};
      return{pages:document.querySelectorAll(root+' .cherry-node[data-hash="pick"]').length,
        color:pick.style.fill,sourceColor:normalise(source),ringColor:ring.style.stroke,targetColor:normalise(L.chainColorOf('pick')),
        pageD:pick.getAttribute('d'),pageStroke:pick.style.stroke,
        remotePage:!!remote,unknownColor:document.querySelector('#frontDots .cherry-node[data-hash="unknown"]').style.fill,
        ordinaryPages:document.querySelectorAll('.cherry-node[data-hash="work"],.cherry-node[data-hash="source"]').length,
        merge:document.querySelectorAll('#frontDots .merge-node[data-hash="merge"]').length,
        mergeAsPick:document.querySelectorAll('.cherry-node[data-hash="merge"]').length,
        idleTrace:document.querySelector('#pickTrace').childElementCount,
        actualEdges:[...document.querySelectorAll('#frontEdges [data-parent],#frontRemote [data-parent]')].every(e=>L.commits.find(c=>c.hash===e.dataset.child)?.parents.includes(e.dataset.parent)),
        oldAnnotations:document.querySelectorAll('#rebaseLinks,.rebase-link,.rebase-label').length};
    },mode);
    assert.equal(state.pages,1);assert.equal(state.color,state.sourceColor);assert.equal(state.ringColor,state.targetColor);
    assert.notEqual(state.color,state.targetColor);assert.equal(state.pageStroke,'none');assert.match(state.pageD,/ H .* L .* V .* H .* Z$/);
    assert.equal(state.remotePage,true);assert.equal(state.unknownColor,'var(--muted)');assert.equal(state.ordinaryPages,0);
    assert.equal(state.merge,1);assert.equal(state.mergeAsPick,0);assert.equal(state.idleTrace,0);assert.equal(state.actualEdges,true);assert.equal(state.oldAnnotations,0);
    await page.locator('.hit[data-hash="pick"]').hover();
    await page.locator('#pickTrace .pick-provenance[data-source="source"][data-picked="pick"]').waitFor({state:'attached'});
    const trace=await page.locator('#pickTrace .pick-provenance').evaluate(e=>({dash:getComputedStyle(e).strokeDasharray,width:getComputedStyle(e).strokeWidth,marker:getComputedStyle(e).markerEnd,gitParent:e.hasAttribute('data-parent')}));
    assert.equal(trace.dash,'none');assert.equal(trace.width,'1.1px');assert.match(trace.marker,/pickArrow/);assert.equal(trace.gitParent,false);
    assert.equal(await page.locator('#pickTrace circle').count(),0,'hover must not add misleading remote-state circles');
    assert.equal(await page.locator('.hit[data-hash="pick"]').getAttribute('data-relations'),'cherry-pick:source');
    assert.doesNotMatch(await page.locator('#tip').textContent(),/摘取提交|来源匹配|本机 cherry-pick|唯一等价补丁|补丁校验/);
    if(style==='default'&&orient==='h'&&!fold&&mode==='local')await page.screenshot({path:join(out,'cherry-pick-single-hover.png')});
    await page.mouse.move(8,8);assert.equal(await page.locator('#pickTrace path').count(),0);
    await page.locator('.hit[data-hash="source"]').hover();assert.equal(await page.locator('#pickTrace path').count(),0);
    await page.locator('.hit[data-hash="unknown"]').hover();assert.equal(await page.locator('#pickTrace path').count(),0);
    assert.match(await page.locator('#tip').textContent(),/cherry-pick:未知/);
    await page.mouse.move(8,8);
  }
  // Do not draw to an off-window source or to a projected lane/viewport edge.
  graphFixture={...fixture,graphKey:'missing-source',commits:fixture.commits.filter(c=>c.hash!=='source'),refs:fixture.refs.filter(r=>r.hash!=='source')};
  await page.evaluate(f=>{window.__gittySetOrientation('h');window.__gittySetStyle('default');window.__pickTest.render(f);},graphFixture);
  await page.locator('.hit[data-hash="pick"]').hover();assert.equal(await page.locator('#pickTrace path').count(),0);
  assert.match(await page.locator('#tip').textContent(),/来源位于当前历史窗口外/);
  await page.mouse.move(8,8);
  const long=structuredClone(fixture);long.commits=long.commits.filter(c=>!['work','merge'].includes(c.hash));
  let parent='base';for(let i=0;i<45;i++){const hash='work'+i;long.commits.push(c(hash,[parent],i+2));parent=hash;}
  long.commits.find(c=>c.hash==='pick').parents=[parent];long.commits.find(c=>c.hash==='pick').time=100;
  long.commits.sort((a,b)=>b.time-a.time);
  long.refs=long.refs.filter(r=>r.hash!=='merge');
  graphFixture={...long,graphKey:'long-history'};
  await page.setViewportSize({width:1200,height:420});await page.evaluate(f=>window.__pickTest.render(f),graphFixture);
  await page.locator('.hit[data-hash="pick"]').hover();
  assert.equal(await page.locator('#pickTrace path').count(),0);
  assert.match(await page.locator('#tip').textContent(),/当前屏幕外/);
  await page.mouse.move(8,8);
  // Each pane has its own decorations, DOM IDs and hover lifecycle.
  graphFixture=fixture;
  await page.setViewportSize({width:1800,height:420});await page.goto(url+'/split.html');
  const left=page.frameLocator('#left'),right=page.frameLocator('#right');
  await left.locator('.cherry-node[data-hash="pick"]').first().waitFor({state:'attached'});
  await right.locator('.cherry-node[data-hash="pick"]').first().waitFor({state:'attached'});
  await left.locator('.hit[data-hash="pick"]').hover();
  assert.equal(await left.locator('#pickTrace .pick-provenance').count(),1);assert.equal(await right.locator('#pickTrace .pick-provenance').count(),0);
  await right.locator('.hit[data-hash="pick"]').hover();
  assert.equal(await left.locator('#pickTrace .pick-provenance').count(),0);assert.equal(await right.locator('#pickTrace .pick-provenance').count(),1);
  await page.screenshot({path:join(out,'cherry-pick-split-hover.png')});
  await page.evaluate(()=>window.__gittySetStyle('bauhaus'));
  await left.locator('html[data-style=bauhaus]').waitFor();await right.locator('html[data-style=bauhaus]').waitFor();
  assert.equal(await right.locator('#pickTrace .pick-provenance').count(),0);
  await left.locator('.hit[data-hash="pick"]').hover();assert.equal(await left.locator('#pickTrace .pick-provenance').count(),1);
  await page.locator('#mode-left [data-mode=remote]').click();assert.equal(await left.locator('#pickTrace .pick-provenance').count(),0);
  // Native WebView2 can omit a child mouseout on crossing into the parent
  // header. Reproduce that stale state without relying on a browser's timing.
  await right.locator('.hit[data-hash="pick"]').dispatchEvent('mouseover');
  await right.locator('#pickTrace .pick-provenance').waitFor({state:'attached'});
  await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:10,clientY:10})));
  await right.locator('#pickTrace .pick-provenance').waitFor({state:'detached'});
  await right.locator('.hit[data-hash="pick"]').dispatchEvent('mousemove');
  await right.locator('#pickTrace .pick-provenance').waitFor({state:'attached'});
  await page.evaluate(()=>document.querySelector('#right').contentWindow.postMessage({type:'gitty-pane-command',command:'clear-hover',value:0},location.origin));
  await page.waitForTimeout(30);
  assert.equal(await right.locator('#pickTrace .pick-provenance').count(),1,'a stale cross-process clear must not erase a new hover');
  await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:10,clientY:10})));
  await right.locator('#pickTrace .pick-provenance').waitFor({state:'detached'});
  await left.locator('.hit[data-hash="pick"]').dispatchEvent('mouseover');
  await left.locator('#pickTrace .pick-provenance').waitFor({state:'attached'});
  await right.locator('body').dispatchEvent('pointerover');
  await left.locator('#pickTrace .pick-provenance').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Cherry-pick UI passed: 16 theme/orientation/fold/view combinations, source-colour page, remote rings, merge diamonds, hover-only provenance, unknown/offscreen sources and independent dual panes.');
}finally{
  await browser?.close();if(server.exitCode===null){const exited=new Promise(r=>server.once('exit',r));server.kill();await exited;}
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()));assert.ok(basename(scratch).startsWith('gitty-pick-ui-'));rmSync(scratch,{recursive:true,force:true,maxRetries:6,retryDelay:100});
}
