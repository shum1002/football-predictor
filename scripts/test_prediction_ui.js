// node scripts/test_prediction_ui.js — no network or DOM dependencies
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname,'..','js',file),'utf8');
const params = require('../model_params.json');
const engine = source('predict_engine.js');
const predict = vm.runInNewContext(engine.slice(0,engine.indexOf('function bayesBlend'))+'; MODEL_PARAMS=params; predict;', {params});
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10, a+' != '+b);
for (const h of [.15,1.65,4.2]) for (const a of [.25,1.10,3.75]) for (const rq of [-1,0,1]) {
  const p = predict(h,a,rq);
  const sums = [0,0,0,0,0,0,0,0];
  p.mat.forEach((row,i)=>row.forEach((mass,j)=>{
    assert.ok(mass>=0);
    sums[i>j?0:i===j?1:2]+=mass;
    sums[i+rq>j?3:i+rq===j?4:5]+=mass;
    if (i+j>2) sums[6]+=mass;
    if (i*j>0) sums[7]+=mass;
  }));
  [p.hw,p.dr,p.aw,p.rq.hw,p.rq.dr,p.rq.aw,p.o25,p.btts].forEach((v,i)=>near(v,sums[i]));
  near(p.hw+p.dr+p.aw,1);
  if (!rq) near(p.hw,p.rq.hw);
}
async function check() {
  let now = Date.parse('2026-12-28T08:00:00Z');
  class Clock extends Date { static now(){return now;} }
  let requests = 0;
  const data = {updatedAt:'2026-12-28 15:00:00 CST', predictions:[
    {home:'A',away:'B',salesDate:'2026-12-28',code:'1',kickoff:'12-29 00:10',pool:'beidan',probs:[44,25,31]},
    {home:'C',away:'D',salesDate:'2026-12-28',code:'2',pool:'beidan',probs:[4,5,6]}]};
  const ctx = {Date:Clock,window:{},fetchDyn:async()=>{requests++;return {ok:true,json:async()=>data};}};
  vm.runInNewContext(source('aether_adapter.js'), ctx);
  const api = ctx.window.AetherFoot;
  await Promise.all([api.load(),api.load()]);
  assert.equal(requests,1);
  const find=(h='A',k='12-29 00:10')=>api.lookup(h,'B','BD1','2026-12-28','beidan',k);
  assert.ok(find());assert.equal(find('C'),null);assert.equal(find('A','12-29 01:10'),null);
  assert.equal(api.lookup('C','D','BD2','2026-12-28','beidan'),null);
  now+=11*3600000; assert.equal(find(),null);
  const core=source('app_core.js');
  let calls=0;
  ctx.fetchDyn=async()=>{calls++;return {ok:calls!==1,json:async()=>({matches:[]})}};
  const load=vm.runInNewContext(core.slice(core.indexOf('let scheduleSnapshot'),core.indexOf('const STATIC_MEM_CACHE'))+';loadScheduleSnapshot;',ctx);
  await assert.rejects(load());
  await Promise.all([load(),load(),load()]);assert.equal(calls,2);
  await load();assert.equal(calls,2);
  now+=30001;await load();assert.equal(calls,3);
  console.log('PASS: 27 matrix cases, snapshot identity/expiry, schedule coalescing, retry and TTL');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
