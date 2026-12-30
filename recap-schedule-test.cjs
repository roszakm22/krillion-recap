const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
(async()=>{
 const src=fs.readFileSync('worker.mjs','utf8').replace(/^import .*/,'class DurableObject{}')
  .replace('const SCREENSHOT_INTERVAL_MS = 10_500','const SCREENSHOT_INTERVAL_MS = 0')
  .replaceAll('CENTRAL.format(new Date())','"2027-01-24"');
 const {default:worker,RecapImage}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
 const ledger=new RecapImage(),db=new DatabaseSync(':memory:'),store=new Map(),images=[];
 ledger.ctx={storage:{sql:{exec(q,...params){const rows=db.prepare(q).all(...params);return {toArray:()=>rows}}},
  transactionSync:f=>f(),get:k=>store.get(k),put:(k,v)=>store.set(k,v)}};
 const env={RECAP_KEY:'test',RECAP_IMAGES:{getByName:key=>key==='score-history'?ledger:{save(){}}},
  BROWSER:{quickAction:async(_,opts)=>{images.push(opts.html);return new Response('png',{headers:{'Content-Type':'image/png'}})}}};
 for(let i=0;i<7;i++){
  const date='2027-01-'+(18+i);
  const messages=['Anna','Evan'].map((name,k)=>({id:i+'-'+k,createdDateTime:date+'T14:00:00Z',from:{user:{id:name,displayName:name+' Private'}},
    body:{content:'Krillion #'+(187+i)+' 🦐\n'+(k?210:300)}}));
  images.length=0;
  const response=await worker.fetch(new Request('https://example.com/recap',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({date,messages})}),env);
  const result=await response.json();
  assert.equal(result.summaryCards?.length,2);
  assert.equal(images.length,3);
  assert.match(images[1],i===6?/WEEKLY FINALE/:/WEEKLY LEADERBOARD/);
  if(i===6){
   assert.match(images[2],/SEASON LEADERBOARD/);
   assert.match(images[2],/1,800/);
   assert(!images[2].includes('2,100'));
   continue;
  }
  assert.match(images[2],/WEEKLY WIN ODDS/);
  assert(!images[2].includes('Private'));
  const rows=[];
  const document={getElementById:()=>({append:r=>rows.push(r)}),createElement:()=>({children:Array.from({length:6},()=>({firstChild:{style:{}}}))})};
  const results=vm.runInNewContext(images[2].split('<script>')[1].split('</script>')[0]+';odds',{document,Math});
  assert.equal(rows.length,results.filter(o=>o.wins>300).length);
  assert.equal(rows.find(r=>r.children[1].textContent==='Anna').children[2].textContent,((i+1)*300).toLocaleString('en-US'));
  assert(rows.every(row=>Number.isFinite(row.children[5].textContent)));
  if(i===0){
   rows.length=0;
   const script=images[2].split('<script>')[1].split('</script>')[0];
   vm.runInNewContext(script.replace(/const odds=weeklyOdds.*;/,'card.runs=30000;const odds=[29600,300.2,300,299].map(wins=>({wins,q:{label:"Test"},score:300,remaining:2,paths:[[800]]}));'),{document});
   assert.equal(rows.length,2);
   const {targetAverage,card,target}=vm.runInNewContext(script+';({targetAverage,card,target})',{document,Math});
   assert.equal(card.runs,30000);
   assert.equal(target,Math.ceil(card.total/30000));
   class SlowDate extends Date {static now(){return (this.t=(this.t||0)+1000)}}
   const slow=vm.runInNewContext(script+';({card,odds,baseline:weeklyOdds({people,weeks:new Map([[monday,totals]])},day,monday)})',{document,Math,Date:SlowDate});
   assert.equal(slow.card.runs,3000);
   assert.deepEqual(slow.odds.map(o=>o.wins),slow.baseline.map(o=>o.wins));
   assert.equal(slow.card.total,slow.baseline[0].paths.at(-1).reduce((s,_,i)=>s+Math.max(...slow.baseline.map(o=>o.paths.at(-1)[i])),0));
   assert.equal(targetAverage({remaining:4,score:945},2400),364);
   assert.equal(targetAverage({remaining:4,score:915},2400),372);
   assert.equal(targetAverage({remaining:5,score:915},2400),297);
   assert.equal(targetAverage({remaining:0,score:915},2400),'—');
   assert.equal(targetAverage({remaining:1,score:915},2400),'>700');
   assert.match(images[2],/TARGET AVG/);
   assert.equal(rows[1].children[4].textContent,'>1.0%');
  }
  assert(Math.abs(results.reduce((n,o)=>n+o.wins,0)-30000)<1e-6);
 }
 console.log('Seven recap days, odds rendering and season rollover passed');
})().catch(e=>{console.error(e.message,e.stack.slice(0,200));process.exitCode=1});
