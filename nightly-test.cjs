const {readFileSync}=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const assert=require('node:assert/strict');

(async()=>{
 const src=readFileSync('worker.mjs','utf8').replace(/^import .*/,'class DurableObject{}');
 const {default:worker,RecapImage}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
 const config=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
 assert.deepEqual(config.triggers.crons,['45 3,4 * * *']);
 const db=new DatabaseSync(':memory:'),kv=new Map(),ledger=new RecapImage();
 ledger.ctx={storage:{
  sql:{exec(query,...args){const rows=db.prepare(query).all(...args);return {toArray:()=>rows}}},
  transactionSync:f=>f(),get:k=>kv.get(k),put:(k,v)=>kv.set(k,v)
 },blockConcurrencyWhile:f=>f()};
 const env={RECAP_IMAGES:{getByName(name){assert.equal(name,'score-history');return ledger}}};
 const trigger=iso=>worker.scheduled({scheduledTime:Date.parse(iso)},env);
 let runs=0;
 const onlyRead={RECAP_IMAGES:{getByName(){return {refreshDashboard:async source=>{
  assert.equal(source,'Nightly sync');runs++;return {status:'synced'};
 }}}}};
 for(const [date,correct] of [['2026-12-18',4],['2027-07-09',3],['2027-03-15',3],['2027-11-08',4]]){
  runs=0;
  for(const hour of [3,4]){
   const before=runs;
   await worker.scheduled({scheduledTime:Date.parse(date+'T0'+hour+':45:00Z')},onlyRead);
   assert.equal(runs-before,Number(hour===correct));
  }
  assert.equal(runs,1);
 }
 const original=global.fetch;
 const clock=require('node:test').mock.timers;
 clock.enable({apis:['Date'],now:Date.parse('2026-12-18T04:45:00Z')});
 ledger.env={DASHBOARD_SYNC_URL:'https://example.test/invoke?sig=fixture'};
 let calls=0;
 global.fetch=async(url,options)=>{
  calls++;
  assert.equal(String(url),ledger.env.DASHBOARD_SYNC_URL);
  assert.equal(options.body,'{}');
  return Response.json({messages:[{id:'late',createdDateTime:'2026-12-13T03:10:00Z',from:{user:{id:'fixture',displayName:'Test Swimmer'}},body:{content:'Krillion #150 🦐\n240\n🐟🐟🐟🐟🦑⬛🦑'}}]});
 };
 try{
  await trigger('2026-12-18T04:45:00Z');
  await trigger('2026-12-18T04:45:00Z');
  assert.equal(calls,1);
  const events=await ledger.events();
  assert(events.every(e=>e.source==='Nightly sync'));
  assert(events.some(e=>e.summary.includes('cooldown')));
  assert.equal(db.prepare("SELECT count(*) AS n FROM scores WHERE puzzle=150 AND score=240").get().n,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='reminder_runs'").get().n,0);
 }finally{global.fetch=original;clock.reset()}
 console.log('Nightly sync, time zones, cooldown and score storage passed');
})().catch(error=>{console.error(error.message);process.exitCode=1});
