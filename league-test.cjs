const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const rawSource=fs.readFileSync('worker.mjs','utf8');
const src=rawSource.replace('${FORECAST_SOURCE}\nfunction duelStats',rawSource.split('const FORECAST_SOURCE = '+String.fromCharCode(96))[1].split(String.fromCharCode(96))[0]+'\nfunction duelStats');
const {calendar,caption}=vm.runInNewContext(src.slice(src.indexOf('const DAY_MS'),src.indexOf('function puzzleNumber'))+
 ';({calendar:seasonCalendar("2029-06-01"),caption:seasonCaption})');
assert.equal(caption('2026-12-17'),'Fall 2026 · Day 109/141');
assert.equal(caption('2027-01-18'),'Fall 2026 · Day 141/141');
assert.equal(caption('2027-01-19'),'Spring 2027 · Day 1/117');
assert.equal(caption('2027-05-15'),'Spring 2027 · Day 117/117');
assert.equal(caption('2027-05-16'),'Summer 2027 · Day 1/106');
assert(caption('2028-02-29').includes('Spring 2028'));
assert(caption('2029-05-13').includes('projected'));
for(const term of calendar.slice(0,9)){
 assert(caption(term.start).includes('Day 1/'));
 assert(caption(term.end).includes('Day '+term.length+'/'+term.length));
}
const part=src.slice(src.indexOf('// League calculations'),src.indexOf('function paintCard'));
const util=src.slice(src.indexOf('const termOn=d=>'),src.indexOf('let today=data.today'));
const {buildLeague,weeklyOdds,shiftDay}=vm.runInNewContext(util+part+';({buildLeague,weeklyOdds,shiftDay})',{calendar});
const day='2026-12-14';
const make=(id,points)=>({id,label:['Murphy','Anna','Evan'][id],games:points.flatMap((n,i)=>n==null?[]:[[shiftDay(day,i),n,152+i,0,30]])});
const roster=[make(0,[450,300,350,null,null,null,700]),make(1,[295,295,340,310,280,220,290]),make(2,[160,180,160])];
const l=buildLeague(roster,'2026-12-21'),[a,b,c]=l.people;
assert(Math.abs(a.elo+b.elo+c.elo-4500)<1e-6);
assert.equal(a.wins,4);
assert.equal(a.power,100);
assert.equal(a.rival.id,1);
assert.equal(a.margin,410);
for(const i of [0,1,3,6,8])assert(a.awards.has(i));
assert(c.awards.has(2));assert(b.awards.has(9));assert(b.awards.has(5));
assert.equal(b.titles,1);
assert.equal(l.seasons.get('2026-08-31').get(0),1800);
const tie=buildLeague([make(0,[200]),make(1,[200]),make(2,[])],day);
assert.equal(tie.people[0].elo,1500);assert.equal(tie.people[0].power,50);
assert.equal(tie.people[2].power,null);
const miss=buildLeague([make(0,[200]),make(1,[150,300]),make(2,[100,180])],shiftDay(day,1));
assert.equal(miss.people[0].power,50);
assert(buildLeague(roster,'2026-12-28').people[0].awards.has(7));
const odds=weeklyOdds(l,'2026-12-21','2026-12-21');
assert.deepEqual(odds,weeklyOdds(l,'2026-12-21','2026-12-21'));
assert(Math.abs(odds.reduce((n,o)=>n+o.wins,0)-3000)<1e-6);
assert.equal(weeklyOdds(l,'2026-12-20',day)[0].wins,3000);
assert.equal(weeklyOdds(buildLeague([],day),day,day).length,0);
console.log('League tests passed');
// Exercise the navigation and generated markup without touching Teams.
const nodes={},$=id=>nodes[id]??={querySelectorAll:()=>[]};
const data={today:'2026-12-21',monday:'2026-12-21',players:roster};
const context={calendar,data,$,document:{createElement(){}}};
vm.runInNewContext(src.slice(src.indexOf('const termOn=d=>'),src.indexOf('let range=2'))+
 src.slice(src.indexOf('// League calculations'),src.indexOf('function draw(){'))+
 src.slice(src.indexOf('function streaks'),src.indexOf('function detail(p)')),context);
for(const name of ['Rankings','Players','Records','Odds','Seasons','Awards','System','Dashboard']){
 vm.runInNewContext('leaguePage="'+name+'";leagueView()',context);
 assert.equal(nodes.homeBoard.hidden,name!=='Dashboard');
 assert(!/NaN|undefined/.test(nodes.leaguePanel.innerHTML));
}
console.log('Navigation tests passed');

const evaluate=code=>vm.runInNewContext(code,context);
const awards=evaluate('awardWinners(league,"2026-12-14")');
assert.equal(awards.find(a=>a.title==='Weekly crown').winners[0].id,1);
assert.equal(awards.find(a=>a.title==='Deepest dive').value,'700 pts');
assert.equal(evaluate('awardWinners(league,"2026-11-09").length'),0);
assert.equal(evaluate('stageFor({awards:new Map([[2,1],[7,1]])}).index'),0);
assert.equal(evaluate('stageFor({awards:new Map([[1,1],[3,1]])}).index'),1);
assert.equal(evaluate('formStats(league.people[0]).clutch'),null);
assert.equal(evaluate('formStats(league.people[0]).drop'),null);
assert.equal(evaluate('difficulty({count:2,totals:[60,80,0,20,40,100,160]})[0].num'),3);
assert(!evaluate('JSON.stringify(publicArchive())').includes('"id":'));
assert(evaluate('healthRows([{source:"Nightly sync",occurred:1,summary:"Puzzle #150 · 2 players saved."}])').includes("Synced"));
assert(evaluate('healthRows([{source:"Reminders",occurred:1797528628466,summary:"No DMs sent."}])').includes("No DMs"));
console.log('Awards, System and evolution passed');

const split=buildLeague([{id:0,label:'A',games:[
 ['2026-12-20',50,158],['2027-01-18',100,187],['2027-01-19',200,188],
 ['2027-05-16',300,305],['2027-08-30',400,411]
]}],'2027-08-30');
assert.deepEqual([...split.seasons.values()].map(board=>board.get(0)),[150,200,300,400]);
assert(!/draftStats|Fantasy draft|draftRow/.test(src));
console.log('Academic calendar passed');

assert(!src.includes('<button>Lab</button>'));
assert(nodes.questionPreview.textContent.includes('Waiting'));
data.questionStats={154:{count:2,totals:[30,60,0,0,100,120,60]},155:{count:1,totals:[10,30,60,85,100,15,30]}};
evaluate('showQuestions()');
assert.match(nodes.questionPreview.textContent,/#155 .*Q1 .*10 pts/);
evaluate('showQuestions("154")');
assert.match(nodes.questionPreview.textContent,/#154 .*Q3, Q4/);
assert.equal(nodes.questionChart.innerHTML.match(/class="difficulty"/g).length,7);
console.log('Question card passed');
const chartContext=context;vm.runInNewContext("let selected=0,range=2",context);nodes.plot={clientWidth:300};
vm.runInNewContext(src.slice(src.indexOf('let histogramPlayers='),src.indexOf('tabs.forEach((b,i)=>b.onclick'))+
 ';histogramPlayers=[{label:"A",id:0,games:[],scores:[100],mean:100}];histogramScores=[100,200];showHistogram()',chartContext);
assert.match(nodes.meanPreview.textContent,/150 pts/);
assert.equal(nodes.miniBars.innerHTML.match(/<rect/g).length,14);
assert.match(nodes.legend.innerHTML,/A mean 100/);
vm.runInNewContext('histogramPlayers=[];histogramScores=[];showHistogram()',chartContext);
assert.equal(nodes.miniBars.innerHTML,'');
assert.match(nodes.plot.innerHTML,/No scores/);
assert(!src.includes('krillionView'));
console.log('Unified histogram passed');
context.reports=[
 {source:'Reminders',occurred:1797528628466,summary:'Read 50 chat messages.\nDM sent · A, B, C, D, E, F'},
 {source:'Reminders',occurred:1797529201810,summary:'Skipped #155. A reminder run already claimed this puzzle.'},
 {source:'Reminders',occurred:1797529202341,summary:'DM loop skipped.\nNo DMs sent.'}
];
const systemLog=evaluate('healthRows(reports)');
assert.match(systemLog,/Reminders.*6 DMs accepted.*channelLog ok"><div>Backup check.*6 DMs sent earlier/);
const backupRow=()=>evaluate('healthRows(reports)').split('Backup check')[1].split('Group recap')[0];
context.reports[0].occurred-=86400000;
assert(!backupRow().includes('sent earlier'));
context.reports[0].occurred+=86400000;
context.reports[0].summary='DM sent · A';
assert(backupRow().includes('1 DM sent earlier'));
context.reports[0].summary+='\nDM failed · B';
assert(!backupRow().includes('sent earlier'));
context.reports[2].summary='DM failed · C';
assert(backupRow().includes('Check audit'));
assert(evaluate('reactor(3,4)').includes('75%'));
assert(!evaluate('reactor(0,0)').includes('NaN'));
// Each matchup uses paired draws and every replay prefix preserves title shares.
context.draws=odds;
for(const n of [1,51,1000,3000]){
 assert(Math.abs(odds.reduce((s,o)=>s+o.credits[n],0)-n)<1e-6);
 assert.equal(evaluate('duelStats(draws[0],draws[1],'+n+').reduce((a,b)=>a+b)'),n);
}
for(const o of odds){
 assert.equal(o.credits[3000],o.wins);
 assert.equal(o.paths.length,8);
 assert(o.paths[0].every(v=>v===o.score));
}
const sunday=weeklyOdds(l,'2026-12-20',day);
assert(sunday[0].paths[1].every(v=>v===sunday[0].score));
context.fixed=weeklyOdds(buildLeague([make(0,[null,null,null,null,null,null,100]),make(1,[null,null,null,null,null,null,100])],'2026-12-20'),'2026-12-20',day);
assert.equal(evaluate('duelStats(...fixed,3000)[1]'),3000);
assert.equal(context.fixed[0].wins,1500);
assert.match(evaluate('forecastMatchup(...fixed,3000)'),/Final totals are fixed/);
assert.match(evaluate('forecastPanel(draws)'),/All Players.*Sun.*data-curve/);
let tick;
context.setInterval=fn=>{tick=fn;return 1};
context.clearInterval=()=>{tick=null};
evaluate('leaguePage="Odds";leagueView()');
$('mcPick0').value='0';$('mcPick1').value='1';$('mcSeek').value='3000';
evaluate('replayForecast()');
assert.equal(nodes.mcSeek.value,1);
tick();evaluate('replayForecast()');assert.equal(tick,null);
evaluate('replayForecast()');
for(let i=0;i<120&&tick;i++)tick();
assert.equal(nodes.mcSeek.value,3000);
assert.equal(nodes.mcResult.innerHTML,evaluate('fieldForecast(league.odds,3000,-1)'));
assert.equal(nodes.mcResult.innerHTML.match(/data-curve/g).length,odds.length);
assert.equal(evaluate('fieldForecast(draws,3000,1)').match(/data-curve/g).length,odds.length+2);
for(const key of ['mcAll','mcDuel'])$(key).setAttribute=()=>{};
evaluate('forecastMode(false)');
assert.equal(nodes.mcResult.innerHTML,evaluate('forecastMatchup(league.odds[0],league.odds[1],3000)'));
assert.equal(nodes.mcResult.innerHTML.match(/data-curve/g).length,6);
assert.match(nodes.mcResult.innerHTML,/C[0-9]/);
assert(!/NaN|undefined/.test(nodes.mcResult.innerHTML));
evaluate('forecastMode(true)');
assert(nodes.mcPair.hidden&&!nodes.mcKeys.hidden);
console.log('Paired simulation, fan chart and replay passed');
// Recent form, shared difficulty, plausible score increments and single-run UI.
const asOf=shiftDay(day,3);
const trends=weeklyOdds(buildLeague([make(0,[100,200,300,400]),make(1,[400,300,200,100])],asOf),asOf,day);
assert(trends.find(o=>o.q.id===0).form>trends.find(o=>o.q.id===1).form);
for(const o of trends)assert(o.paths[1].every(v=>v===o.score));
context.puzzlePool=[0,1,2].map(id=>{const q=make(id,[100,400,200]);return {q,recent:q.games}});
const effects=evaluate('prepareForecast(puzzlePool,"2026-12-16")');
assert(effects.past[0]<0&&effects.past[1]>0);
const short=weeklyOdds(tie,day,day);
assert(new Set(short[0].paths[2]).size>10);
let legal=new Set([0]);
for(let i=0;i<7;i++)legal=new Set([...legal].flatMap(v=>[0,10,15,30,60,85,100].map(p=>v+p)));
for(const o of short)for(let d=1;d<o.paths.length;d++)
 assert(o.paths[d].every((v,i)=>legal.has(v-o.paths[d-1][i])));
const press=id=>nodes.leaguePanel.onclick({target:{closest:()=>({id,dataset:{},setAttribute(){}})}});
press('mcShow');
assert(nodes.mcNext.disabled);
press('mcPrev');
assert.match(nodes.mcResult.innerHTML,/Run #2,999/);
assert.equal(nodes.mcResult.innerHTML.match(/class="mcExample"/g).length,odds.length);
evaluate('forecastMode(false)');
assert.equal(nodes.mcResult.innerHTML.match(/class="mcExample"/g).length,2);
press('mcNext');
assert.match(nodes.mcResult.innerHTML,/Run #3,000/);
press('mcShow');
assert(!nodes.mcResult.innerHTML.includes('mcExample'));
console.log('Forecast assumptions, valid score draws and individual runs passed');
const round=(id,scores,day='2026-12-19')=>({id,day,field:scores.map((score,i)=>({q:{label:'P'+i},score}))});
context.puzzles=[
 round(101,[10]),round(102,[0,100,200,300,400]),round(103,[200,200,200,200,200]),
 round(104,[350,350,350,350,350]),round(105,[0,0,0,0,0],'2026-12-21')
];
assert.equal(evaluate("puzzleRanks(puzzles,today).ranked.map(g=>g.place).join()"),'1,1,3');
assert.equal(evaluate("puzzleRanks(puzzles,today,true).ranked[0].id"),104);
assert.equal(evaluate("puzzleRanks(puzzles,today).others.map(g=>g.id).join()"),'105,101');
assert.equal(evaluate("puzzleRanks(puzzles,'2026-12-22').ranked[0].id"),105);
evaluate('league.games=puzzles;expandedPuzzle=103;showPuzzleRanks()');
assert.match(nodes.puzzleResults.innerHTML,/P0 &amp; P1 &amp; P2 &amp; P3 &amp; P4/);
assert.match(nodes.puzzleResults.innerHTML,/Provisional/);
assert.match(nodes.puzzleResults.innerHTML,/data-trace/);
assert(!/id="depths"|id="terrain"|trenchTools/.test(src));
console.log('Puzzle rankings, ties, participation and date cutoffs passed');
