// Run the emitted script in a minimal DOM. All network requests stay in this fixture.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('worker.mjs','utf8').replace(/^import .*/,'class DurableObject{}');
const scores={today:'2026-12-17',monday:'2026-12-14',size:3,players:[
 {label:'Anna',games:[['2026-12-16',180,154,0,0,180,0,0,0]]},
 {label:'Murphy',games:[['2026-12-17',240,155,0,0,120,120,0,0]]},
 {label:'Evan',games:[]}
]};
class Element {
 constructor(text=''){
  this.textContent=text;this.children=[];this.selectedOptions=[];this.dataset={};this.style={setProperty(){}};
  this.clientWidth=340;this.attrs={};this.classes=new Set();
  this.classList={toggle:(c,on)=>on?this.classes.add(c):this.classes.delete(c),contains:c=>this.classes.has(c),
   add:c=>this.classes.add(c),remove:c=>this.classes.delete(c)};
 }
 add(e){this.children.push(e)}
 append(e){this.add(e)}
 replaceChildren(...items){this.children=items}
 setAttribute(k,v){this.attrs[k]=String(v)}
 getAttribute(k){return this.attrs[k]}
 querySelectorAll(k){return k==='button'?this.children:[]}
 querySelector(k){return k.startsWith('button')?this.children.find(e=>e.attrs['aria-pressed']==='true'):new Element()}
 showModal(){this.open=true}
 close(){this.open=false}
}
(async()=>{
 const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const env={RECAP_IMAGES:{getByName(){return {dashboard:async()=>scores}}}};
 const read=path=>worker.fetch(new Request('https://example.com/dashboard'+path),env);
 const snap=await read('/snapshot');
 assert.equal(snap.headers.get('Cache-Control'),'no-store');
 assert.deepEqual(await snap.json(),scores);
 const html=await (await read('')).text();
 const script=html.split('<script>').at(-1).split('</script>')[0];
 new vm.Script(html.split('<script type="module">')[1].split('</script>')[0]);
 const preferences=new Map();
 for(const reduced of [false,true]){
  const nodes={},el=id=>nodes[id]??=new Element(),intervals={},requests=[];
  const document={body:el('body'),getElementById:el,addEventListener(){},querySelector:el,
   createElement:()=>new Element(),querySelectorAll:k=>k==='nav button'?el('.tabs').children:[]};
  el('.tabs').children=['Today','Week','All'].map(t=>new Element(t));
  el('leagueNav').children=['Dashboard','Rankings','Odds','Awards'].map(t=>new Element(t));
  const next=structuredClone(scores);
  next.players.reverse();
  next.players[0].games.push(['2026-12-17',305,155,0,0,0,0,0,0]);
  const ctx=vm.createContext({document,window:{},navigator:{},innerWidth:reduced?390:1200,innerHeight:800,
   performance,AbortController,setTimeout,clearTimeout,Option:class{},addEventListener(){},requestAnimationFrame(){},cancelAnimationFrame(){},
   matchMedia:q=>({matches:reduced&&q.includes('reduced-motion')}),
   localStorage:{setItem:(k,v)=>preferences.set(k,v),getItem:k=>preferences.get(k),removeItem:k=>preferences.delete(k)},
   setInterval:(fn,ms)=>{intervals[ms]=fn},clearInterval(){},
   fetch:async(path,opts)=>{requests.push([path,opts.method||'GET']);return {ok:true,json:async()=>structuredClone(next)}}});
  vm.runInContext(script,ctx);
  const choose=name=>{el('pin').value=name;el('pin').onchange({target:el('pin')})};
  const tab=name=>el('leagueNav').onclick({target:{closest:()=>el('leagueNav').children.find(e=>e.textContent===name)}});
  if(!reduced)choose('Anna');
  assert.equal(el('pin').value,'Anna');
  assert.equal(el('personal').hidden,false);
  assert.match(el('personalScore').textContent,/#2 this week/);
  assert.equal(el('motion').disabled,reduced);
  el('personalOpen').onclick({currentTarget:el('personalOpen')});
  assert.equal(el('profileName').textContent,'Anna');
  assert.match(el('profileBody').innerHTML,/historyChart trace/);
  await intervals[60000]();
  el('profile').close();
  tab('Odds');
  assert.match(el('leaguePanel').innerHTML,/Anna · 180|Anna · [0-9,]+ pts/);
  assert.equal(el('leaguePanel').innerHTML.includes('mcMoving'),!reduced);
  await intervals[60000]();
  tab('Dashboard');
  el('pool').classes.add('running');
  await intervals[60000]();
  el('pool').classes.clear();
  document.hidden=true;
  await intervals[60000]();
  assert.equal(requests.length,0);
  document.hidden=false;
  await intervals[60000]();
  assert.deepEqual(requests,[['/dashboard/snapshot','GET']]);
  assert.equal(el('refreshStatus').textContent,'Saved scores updated for 1 swimmer.');
  assert.match(el('personalScore').textContent,/#3 this week/);
  assert.equal(el('pick').value,2);
  assert.match(el('plot').innerHTML,/data-trace/);
  if(reduced){choose('');assert(el('personal').hidden);assert.equal(preferences.size,0)}
 }
 console.log('Dashboard script, preferences, reduced motion and read-only updates passed');
})().catch(e=>{console.error(e.stack.slice(0,850));process.exitCode=1});
