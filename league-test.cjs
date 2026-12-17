const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('worker.mjs','utf8');
const part=src.slice(src.indexOf('// League calculations'),src.indexOf('function paintCard'));
const util=src.slice(src.indexOf('const sum=a=>'),src.indexOf('let today=data.today'));
const {buildLeague,weeklyOdds,shiftDay}=vm.runInNewContext(util+part+';({buildLeague,weeklyOdds,shiftDay})');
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
assert.equal(l.months.get('2026-12').get(0),1800);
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
const context={data,$,document:{createElement(){}}};
vm.runInNewContext(src.slice(src.indexOf('const sum=a=>'),src.indexOf('let range=2'))+
 src.slice(src.indexOf('// League calculations'),src.indexOf('function draw(){'))+
 src.slice(src.indexOf('function streaks'),src.indexOf('function detail(p)')),context);
for(const name of ['Rankings','Players','Records','Odds','Seasons','Awards','Lab','System','Dashboard']){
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
assert.equal(evaluate('draftStats(league.people,"2026-12-14",new Map([[0,0],[1,1]]))[0][0].total'),1800);
assert.equal(evaluate('draftStats(league.people,"2026-12-21",new Map([[0,0]]))[0][0].total'),0);
assert(!evaluate('JSON.stringify(publicArchive())').includes('"id":'));
assert(evaluate('healthRows([{source:"Nightly sync",occurred:1,summary:"Puzzle #150 · 2 players saved."}])').includes("Synced"));
assert(evaluate('healthRows([{source:"Reminders",occurred:1,summary:"No DMs sent."}])').includes("No DMs"));
console.log('Awards, Lab, System and evolution passed');
