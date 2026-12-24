import test from 'node:test';
import assert from 'node:assert/strict';
import {MODEL_VERSION,SIGNAL_PROVENANCE_VERSION,collectLoot,collectCatalog,collectFlips,collectCrafts,collectAcquisitionRoutes,collectSellRecommendations,isPriceOpportunity,quoteStatus,normalizeProfile,fleaFee,analyzeHistorySummary,summarizeHistory,mergeRecentQuotes} from './model.mjs';
import {compactSignals,makeDashboard} from './dashboard.mjs';
import {collectMarketHistory} from './data-service.mjs';

const now=Date.parse('2026-10-25T10:00:00Z');
const profile=normalizeProfile({playerLevel:79});
function fixture(){
  const item=(id,patch={})=>({id,name:id,types:[],category:'barter',width:1,height:1,basePrice:100000,price:100000,average:100000,offers:20,scan:new Date(now).toISOString(),buy:[],sell:[],...patch});
  return {market:'pve',flea:{enabled:true,minPlayerLevel:15,foundInRaidRequired:false,sellOfferFeeRate:.05,sellRequirementFeeRate:.05},traders:{t:{id:'t',name:'商人'}},stations:{},tasks:{},crafts:[],
    items:{output:item('output'),material:item('material',{price:10000,average:10000})},
    barters:[{id:'exchange',trader:'t',minTraderLevel:1,offeredItem:{item:'output',count:2},requiredItems:[{item:'material',count:3}]}]};
}
test('two-output barter exposes per-item amounts while retaining complete batch arithmetic',()=>{
  const data=fixture(),row=collectFlips(data,profile,now)[0];
  const expectedFee=fleaFee(100000,100000,data.flea,3,0,2);
  assert.equal(row.count,2);assert.equal(row.purchase,30000);assert.equal(row.fee,expectedFee);
  assert.equal(row.net,200000-expectedFee);assert.equal(row.profit,row.net-row.purchase);
  assert.equal(row.unitPurchase,row.purchase/2);assert.equal(row.unitProfit,row.profit/2);
  assert.equal(row.unitNet,row.net/2);assert.equal(row.unitFee,row.fee/2);
  assert.equal(row.unitTotalCost,(row.purchase+row.fee)/2);
  assert.equal(row.roi,row.unitProfit/row.unitPurchase);
  assert.equal(row.breakEvenMaterialTotal,row.net);
  assert.equal(row.breakEvenMaterialUnitPrice,row.net/3);
  assert.equal(row.bulkDepthUnknown,true);
});
test('merged material demand rejects a cheap trader whose known limit cannot supply the batch',()=>{
  const data=fixture();
  data.barters[0].requiredItems=[{item:'material',count:2},{item:'material',count:2}];
  data.items.material.buy=[{trader:'t',currency:'RUB',priceRUB:1000,minTraderLevel:1,buyLimit:3}];
  const row=collectFlips(data,profile,now)[0];
  assert.equal(row.purchase,40000);assert.equal(row.recipe.length,1);assert.equal(row.recipe[0].count,4);
});
test('acquisition retains ordinary delayed reference quotes but never prices missing or anomalous quotes',()=>{
  for(const market of ['pve','regular','pvp-season']){
    const data=fixture();data.market=market;
    data.items.material.scan=new Date(now-2*3600000).toISOString();
    const delayed=collectAcquisitionRoutes(data,'material',profile,now);
    assert.equal(delayed.market,market);
    assert.equal(delayed.routes.find(r=>r.kind==='flea').cost,10000);
    for(const patch of [{price:null},{price:1000000},{scan:new Date(now-7*3600000).toISOString()}]){
      const changed=structuredClone(data);Object.assign(changed.items.material,patch);
      const route=collectAcquisitionRoutes(changed,'material',profile,now).routes.find(r=>r.kind==='flea');
      assert.equal(route.cost,null);assert.equal(route.incomplete,true);
    }
  }
});
test('two genuine live scans across thirty minutes confirm; a failed intervening quote breaks the streak',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const history=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  const summary=summarizeHistory(history,item,now);
  summary.recent=mergeRecentQuotes([...summary.recent,[now-30*60000,150000,20,1]],item,now);
  const confirmed=analyzeHistorySummary(summary,item,data,profile,now);
  assert.equal(confirmed.short,true);assert.equal(confirmed.confirmations,2);assert.equal(confirmed.confirmationMode,'fast');
  for(const observation of [[now-10*60000,150000,9,1],[now-10*60000,100000,20,1]]){
    const broken={...summary,recent:[...summary.recent,observation]};
    assert.equal(analyzeHistorySummary(broken,item,data,profile,now).short,false);
  }
  const old={...summary,at:now-25*3600000};
  assert.equal(analyzeHistorySummary(old,item,data,profile,now).short,true);
  old.daily=old.daily.map(([date,price])=>[date-30,price]);
  assert.equal(analyzeHistorySummary(old,item,data,profile,now).short,false);
});

test('raw historical observations can confirm sustained hours of high prices without pretending to be live scans',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  const sustained=[6,4,2].map(hours=>({timestamp:now-hours*3600000,priceMin:150000,offerCount:20}));
  const summary=summarizeHistory([...baseline,...sustained],item,now);
  const signal=analyzeHistorySummary(summary,item,data,profile,now);
  assert.equal(signal.short,true);assert.equal(signal.confirmationMode,'history');
  for(const point of sustained)assert.equal(summary.recent.find(p=>p[0]===point.timestamp)[3],2);
  assert.equal(summary.recent.find(p=>p[0]===now)[3],1);
  for(const patch of [{offers:9},{scan:new Date(now-151*60000).toISOString()}]){
    assert.equal(analyzeHistorySummary(summary,{...item,...patch},data,profile,now).short,false);
  }
  const interrupted=[
    sustained.map((p,n)=>n===2?{...p,offerCount:9}:p),
    sustained.map((p,n)=>n===2?{...p,priceMin:100000}:p),
    [sustained[0],sustained[1]],
    sustained.map(p=>({...p,timestamp:p.timestamp-9*3600000}))
  ];
  for(const points of interrupted){
    const broken=summarizeHistory([...baseline,...points],item,now);
    assert.equal(analyzeHistorySummary(broken,item,data,profile,now).short,false);
  }
  const repeated=summarizeHistory([...baseline,sustained[2],sustained[2],sustained[2]],item,now);
  const repeatedSignal=analyzeHistorySummary(repeated,item,data,profile,now);
  assert.equal(repeatedSignal.short,true);assert.equal(repeatedSignal.confirmations,2);
  const oneTime={timestamp:now,priceMin:item.price,offerCount:item.offers};
  const duplicates=summarizeHistory([...baseline,oneTime,oneTime,oneTime],item,now);
  const duplicateSignal=analyzeHistorySummary(duplicates,item,data,profile,now);
  assert.equal(duplicateSignal.short,false);assert.equal(duplicateSignal.confirmations,1);
});

test('two-observation confirmation keeps minimum spans, gaps and source barriers in every market',()=>{
  for(const market of ['pve','regular','pvp-season'])for(const source of [1,2]){
    const data=fixture();data.market=market;
    const item=data.items.output;item.price=150000;item.average=150000;
    const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
    const check=(minutes,barrier=null)=>{
      const summary=summarizeHistory(baseline,item,now);
      summary.recent=mergeRecentQuotes([...summary.recent,[now-minutes*60000,150000,20,source],...(barrier?[barrier]:[])],item,now);
      return analyzeHistorySummary(summary,item,data,profile,now);
    };
    for(const minutes of [0,4,29,31,45,59,151])assert.equal(check(minutes).short,false,`${market}/${source}/${minutes}`);
    for(const minutes of [30,60,120,150]){
      const signal=check(minutes);
      assert.equal(signal.short,true,`${market}/${source}/${minutes}`);assert.equal(signal.confirmations,2);
      assert.equal(signal.confirmationMode,minutes===30?'fast':'history');
    }
    for(const barrier of [[now-30*60000,150000,9,source],[now-30*60000,100000,20,source],[now-30*60000,null,null,3]]){
      assert.equal(check(120,barrier).short,false);
    }
    const aggregate=summarizeHistory(baseline,item,now);
    aggregate.recent=mergeRecentQuotes([...aggregate.recent,[now-120*60000,150000,20,0]],item,now);
    assert.equal(analyzeHistorySummary(aggregate,item,data,profile,now).short,false);
  }
});

test('unknown and aggregated historical offer counts cannot masquerade as confirmation evidence',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  for(const fields of [{},{offerCount:20,offerCountMin:10},{offerCount:20,offerCountAvg:20}]){
    const points=[6,4,2].map(hours=>({timestamp:now-hours*3600000,priceMin:150000,...fields}));
    const summary=summarizeHistory([...baseline,...points],item,now);
    assert.equal(analyzeHistorySummary(summary,item,data,profile,now).short,false);
    for(const point of points)assert.notEqual(summary.recent.find(p=>p[0]===point.timestamp)?.[3],2);
  }
  const summary=summarizeHistory(baseline,item,now);
  summary.recent=[6,4,2].map(hours=>[now-hours*3600000,150000,20]);
  assert.equal(analyzeHistorySummary(summary,item,data,profile,now).short,false);
  summary.recent=[6,4,2].map(hours=>[now-hours*3600000,150000]);
  assert.equal(analyzeHistorySummary(summary,item,data,profile,now).short,false);
});

test('a trader-channel batch uses actual trader proceeds and zero unit sale fee',()=>{
  const data=fixture();data.items.output.fleaLevel=25;data.items.output.sell=[{trader:'t',priceRUB:80000}];
  const [row]=collectFlips(data,{...profile,playerLevel:20},now);
  assert.equal(row.channel,'商人');assert.equal(row.unitNet,80000);assert.equal(row.unitFee,0);
  assert.equal(row.unitPurchase,15000);assert.equal(row.unitProfit,65000);assert.equal(row.unitTotalCost,15000);
  assert.equal(row.breakEvenMaterialTotal,160000);
});

test('three distinct five-minute scans cannot substitute for thirty minutes of persistence',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const points=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  const summary=summarizeHistory(points,item,now);
  summary.recent=mergeRecentQuotes([...summary.recent,...[10,5,0].map(minutes=>[now-minutes*60000,150000,20,1])],item,now);
  const signal=analyzeHistorySummary(summary,item,data,profile,now);
  assert.equal(signal.short,false);assert.equal(signal.watch,true);
  assert.equal(signal.confirmations,3);assert.equal(signal.confirmationSpanMs,10*60000);
});

function recommendationFixture(definitions,market='pve'){
  const data=fixture();data.market=market;data.items={};data.barters=[];
  const signals={entries:{}};
  for(const definition of definitions){
    const {id,price,baseline=price/1.5,...patch}=definition;
    const item={...fixture().items.output,id,name:id,price,average:price,basePrice:baseline,...patch};
    const points=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:baseline,offerCount:20}));
    points.push(...[6,4,2].map(hours=>({timestamp:now-hours*3600000,priceMin:price,offerCount:20})));
    data.items[id]=item;signals.entries[id]={at:now,summary:summarizeHistory(points,item,now)};
  }
  return {data,signals};
}

test('sell recommendations include both gross-price endpoints and only the three intended loot categories',()=>{
  const {data,signals}=recommendationFixture([
    {id:'food-low-end',price:50000,category:'food'},
    {id:'barter-high-end',price:200000},
    {id:'intel',price:100000,category:'other',types:['intelligence']},
    {id:'medical',price:100000,category:'medical'},
    {id:'below',price:49999},{id:'above',price:200001}
  ]);
  const rows=collectSellRecommendations(data,signals,profile,now);
  assert.deepEqual(rows.map(r=>r.itemId).sort(),['barter-high-end','food-low-end','intel']);
  for(const row of rows){
    assert.equal(row.channel,'跳蚤');assert.equal(row.price,data.items[row.itemId].price);
    assert.equal(row.net,row.price-row.fee);assert.ok(row.extraNet>0);
  }
});

test('sell recommendations return the ten greatest additional net proceeds in descending order',()=>{
  const definitions=Array.from({length:12},(_,n)=>({id:`rank-${String(n).padStart(2,'0')}`,price:60000+n*10000}));
  const {data,signals}=recommendationFixture(definitions);
  const rows=collectSellRecommendations(data,signals,profile,now);
  assert.equal(rows.length,10);
  assert.deepEqual(rows.map(r=>r.itemId),definitions.slice(2).reverse().map(d=>d.id));
  for(let n=1;n<rows.length;n++)assert.ok(rows[n-1].extraNet>=rows[n].extraNet);
});

test('sell recommendations use each supplied market book and exclude stale, thin and unconfirmed quotes',()=>{
  const pve=recommendationFixture([{id:'shared',price:150000},{id:'thin',price:150000,offers:9},
    {id:'stale',price:150000,scan:new Date(now-151*60000).toISOString()},
    {id:'watch',price:150000}], 'pve');
  pve.signals.entries.watch.summary=summarizeHistory(
    Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20})),pve.data.items.watch,now);
  const regular=recommendationFixture([{id:'shared',price:150000,baseline:150000}],'regular');
  const season=recommendationFixture([{id:'shared',price:150000}],'pvp-season');season.signals={entries:{}};
  assert.deepEqual(collectSellRecommendations(pve.data,pve.signals,profile,now).map(r=>r.itemId),['shared']);
  assert.deepEqual(collectSellRecommendations(regular.data,regular.signals,profile,now),[]);
  assert.deepEqual(collectSellRecommendations(season.data,season.signals,profile,now),[]);
  assert.deepEqual(collectSellRecommendations(pve.data,pve.signals,profile,now+151*60000),[]);
});

function delayedSignalFixture(ageMinutes=120){
  const data=fixture(),item=data.items.output,scan=now-ageMinutes*60000;
  Object.assign(item,{price:150000,average:150000,scan:new Date(scan).toISOString(),buy:[{trader:'t',priceRUB:40000,currency:'RUB',minTraderLevel:1}]});
  data.stations.s={id:'s',name:'工作台'};
  data.crafts=[{id:'craft',station:'s',level:1,duration:3600,productItem:{item:'output',count:1},requiredItems:[{item:'material',count:3}]}];
  const points=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  points.push(...[4,2,0].map(hours=>({timestamp:scan-hours*3600000,priceMin:150000,offerCount:20})));
  const summary=summarizeHistory(points,item,now),signals={entries:{output:{at:now,summary}}};
  return {data,item,summary,signals};
}

test('confirmed hourly-source quotes stay red through 150 minutes across catalog, loot, trades and recommendations',()=>{
  for(const market of ['pve','regular','pvp-season'])for(const age of [60,120,150]){
    const {data,item,summary,signals}=delayedSignalFixture(age);data.market=market;
    const options={...profile,allowDelayedTrades:true},trend=analyzeHistorySummary(summary,item,data,profile,now);
    assert.equal(trend.short,true);assert.equal(trend.confirmationMode,'history');
    assert.equal(Date.parse(trend.validUntil),Date.parse(item.scan)+150*60000);
    // General quote and purchase policy is unchanged; the signal owns its 150-minute limit.
    assert.equal(quoteStatus(item,data,{},now),age>60?'报价过期':'可参考');
    const rows=[...collectLoot(data,options,now),...collectCatalog(data,options,now),...collectFlips(data,options,now),...collectCrafts(data,options,now)].filter(r=>r.item.id==='output');
    assert.equal(rows.length,5);assert.ok(rows.every(row=>isPriceOpportunity(row,trend,now)));
    assert.deepEqual(collectSellRecommendations(data,signals,profile,now).map(row=>row.itemId),['output']);
    assert.equal(collectSellRecommendations(data,signals,profile,now)[0].quoteAt,item.scan);
  }
});

test('the 150-minute limit expires without new prices and repeated publication cannot extend it',()=>{
  const {data,item,summary,signals}=delayedSignalFixture(150),trend=analyzeHistorySummary(summary,item,data,profile,now);
  const row=collectLoot(data,profile,now).find(r=>r.item.id==='output');
  assert.equal(isPriceOpportunity(row,trend,now),true);
  assert.equal(isPriceOpportunity(row,trend,now+1),false);
  assert.equal(analyzeHistorySummary(summary,item,data,profile,now+1).short,false);
  assert.deepEqual(collectSellRecommendations(data,signals,profile,now+1),[]);
  const published=makeDashboard(data,signals,{records:[]},now+1),entry=published.signals.entries.output;
  assert.equal(published.snapshot.items.output.scan,item.scan);
  assert.equal(entry.summary.at,summary.at);assert.equal(entry.state,'normal');
  assert.deepEqual(entry.summary.recent,summary.recent);
  assert.deepEqual(collectSellRecommendations(published.snapshot,published.signals,profile,now+1),[]);
});

test('relaxed sale freshness does not admit delayed materials, locked routes, losses or invalid prices',()=>{
  const {data,item,summary,signals}=delayedSignalFixture(),options={...profile,allowDelayedTrades:true};
  const trend=analyzeHistorySummary(summary,item,data,profile,now);
  data.items.material.scan=new Date(now-2*3600000).toISOString();
  const routes=[...collectFlips(data,options,now),...collectCrafts(data,options,now)];
  assert.ok(routes.every(row=>row.profit>0));
  assert.equal(routes.filter(row=>isPriceOpportunity(row,trend,now)).length,1);
  assert.equal(routes.find(row=>isPriceOpportunity(row,trend,now)).isBarter,false);
  assert.ok(routes.filter(row=>row.recipe).every(row=>!isPriceOpportunity(row,trend,now)));
  for(const allowDelayedTrades of [false,true]){
    const route=collectAcquisitionRoutes(data,'material',{...profile,allowDelayedTrades},now).routes.find(r=>r.kind==='flea');
    assert.equal(route.cost,allowDelayedTrades?10000:null);
  }
  const direct=routes.find(row=>!row.recipe);
  for(const patch of [{profit:0},{profit:-1},{profit:null},{execution:{executable:false}},{status:'报价异常'}]){
    assert.equal(isPriceOpportunity({...direct,...patch},trend,now),false);
  }
  for(const patch of [{offers:9},{offers:null},{price:null},{average:1000},{types:['noFlea']},{scan:new Date(now+61000).toISOString()}]){
    const changed=structuredClone(data);Object.assign(changed.items.output,patch);
    assert.equal(analyzeHistorySummary(summary,changed.items.output,changed,profile,now).short,false);
    assert.deepEqual(collectSellRecommendations(changed,signals,profile,now),[]);
  }
  assert.deepEqual(collectSellRecommendations(data,signals,{...profile,playerLevel:1},now),[]);
  const noFees=structuredClone(data);noFees.flea.sellOfferFeeRate=null;
  assert.deepEqual(collectSellRecommendations(noFees,signals,profile,now),[]);
});

test('older valid quotes still reject a brief spike, thin observations, price drops and provenance conflicts',()=>{
  const {data,item,summary}=delayedSignalFixture(),scan=Date.parse(item.scan);
  for(const point of [[scan-60*60000,150000,9,2],[scan-60*60000,100000,20,2],[scan-60*60000,null,null,3]]){
    const interrupted={...summary,recent:[...summary.recent,point]};
    assert.equal(analyzeHistorySummary(interrupted,item,data,profile,now).short,false);
  }
  const brief={...summary,recent:[30,15,0].map(minutes=>[scan-minutes*60000,150000,20,1])};
  assert.equal(analyzeHistorySummary(brief,item,data,profile,now).short,false);
});

test('a cached trade loses its signal when material quotes expire before its sale quote',()=>{
  const {data,item,summary}=delayedSignalFixture(),options={...profile,allowDelayedTrades:true};
  data.items.material.scan=new Date(now-59*60000).toISOString();
  const trend=analyzeHistorySummary(summary,item,data,profile,now);
  const rows=[...collectFlips(data,options,now),...collectCrafts(data,options,now)].filter(row=>row.recipe);
  assert.equal(rows.length,2);assert.ok(rows.every(row=>isPriceOpportunity(row,trend,now)));
  assert.ok(rows.every(row=>isPriceOpportunity(row,trend,now+60000)));
  assert.ok(rows.every(row=>!isPriceOpportunity(row,trend,now+60000+1)));
  assert.equal(analyzeHistorySummary(summary,item,data,profile,now+2*60000).short,true);
});

test('matching raw history certifies a live observation once and survives later live merges in either order',()=>{
  const item={...fixture().items.output,price:150000,average:150000};
  const live=[now,item.price,item.offers,1],raw=[now,item.price,item.offers,2];
  for(const input of [[live,raw],[raw,live],[live,raw,live,raw]]){
    let recent=mergeRecentQuotes(input,item,now);
    for(let round=0;round<4;round++){
      recent=mergeRecentQuotes([...recent,live],item,now+round*60000);
      assert.deepEqual(recent,[[now,item.price,item.offers,2]]);
    }
  }
});

test('conflicting or unknown raw observations cannot certify live scans or clear a past conflict barrier',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  const live=[4,2,0].map(hours=>[now-hours*3600000,item.price,item.offers,1]);
  for(const fields of [{priceMin:149999,offerCount:20},{priceMin:150000,offerCount:19},{priceMin:150000},{priceMin:150000,offerCount:null}]){
    const summary=summarizeHistory([...baseline,{timestamp:now-2*3600000,...fields}],item,now);
    summary.recent=mergeRecentQuotes([...live,...summary.recent],item,now);
    assert.equal(summary.recent.find(p=>p[0]===now-2*3600000)[3],3);
    const replay=mergeRecentQuotes([...summary.recent,[now-2*3600000,150000,20,2]],item,now);
    assert.equal(replay.find(p=>p[0]===now-2*3600000)[3],3);
    assert.equal(analyzeHistorySummary({...summary,recent:replay},item,data,profile,now).short,false);
  }
  for(const raw of [[now,149999,20,2],[now,150000,19,2],[now,150000,null,2],[now,150000,undefined,3]]){
    const summary=summarizeHistory(baseline,item,now);
    summary.recent=mergeRecentQuotes([...live,raw],item,now);
    assert.equal(summary.recent.find(p=>p[0]===now)[3],3);
    assert.equal(analyzeHistorySummary(summary,item,data,profile,now).short,false);
  }
});

test('current and past conflict barriers survive later matching raw and live records in every order',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  for(const timestamp of [now-2*3600000,now]){
    const live=[timestamp,150000,20,1],raw=[timestamp,150000,20,2],different=[timestamp,149999,20,2];
    for(const inputs of [[live,different,raw],[different,live,raw],[raw,different,live],
      [[timestamp,null,null,3],raw,live],[raw,[timestamp,null,null,3],live],
      [[timestamp,150000,20,3],raw,live],[raw,[timestamp,150000,20,3],live]]){
      let recent=mergeRecentQuotes(inputs,item,now);
      for(let round=0;round<3;round++){
        recent=mergeRecentQuotes([...recent,raw,live],item,now);
        assert.deepEqual(recent.find(p=>p[0]===timestamp),[timestamp,null,null,3]);
      }
      const summary=summarizeHistory(baseline,item,now);summary.recent=recent;
      const signal=analyzeHistorySummary(summary,item,data,profile,now);
      assert.equal(signal.short,false);assert.equal(signal.currentPrice,item.price);
      assert.equal(signal.quoteAt,item.scan);
    }
  }
});

test('three two-hour raw-matched scans retain history qualification through repeated dashboard compaction',()=>{
  const data=fixture(),item=data.items.output;item.price=150000;item.average=150000;
  const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
  const raw=[4,2,0].map(hours=>({timestamp:now-hours*3600000,priceMin:item.price,offerCount:item.offers}));
  const summary=summarizeHistory(baseline,item,now),at=now-10*60000;
  summary.recent=mergeRecentQuotes([...summary.recent,...raw.map(p=>[p.timestamp,p.priceMin,p.offerCount,1])],item,now);
  assert.equal(analyzeHistorySummary(summary,item,data,profile,now).short,true);
  const historical=summarizeHistory([...baseline,...raw],item,now,at);
  historical.recent=mergeRecentQuotes([...summary.recent,...historical.recent],item,now);
  let published=makeDashboard(data,{entries:{output:{at,summary:historical}}},{records:[]},now);
  for(let round=0;round<3;round++){
    published=makeDashboard(data,compactSignals(published.signals,data,now),{records:[]},now);
    const entry=published.signals.entries.output,signal=analyzeHistorySummary(entry.summary,item,data,profile,now);
    const recent=entry.summary.recent.filter(p=>p[0]>=now-4*3600000);
    assert.equal(entry.at,at);assert.equal(entry.summary.at,at);
    assert.equal(recent.length,3);assert.ok(recent.every(p=>p[3]===2));
    assert.equal(signal.short,true);assert.equal(signal.confirmationMode,'history');assert.equal(signal.confirmations,3);
    assert.equal(signal.confirmationSpanMs,4*3600000);
    assert.equal(analyzeHistorySummary(entry.summary,item,data,profile,now+151*60000).short,false);
  }
});

test('background publication recovers old v5 provenance only by replaying same-market raw cache',async t=>{
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Provenance migration must not fetch during the existing cooldown'));
  for(const market of ['pve','regular','pvp-season'])for(const cacheMarket of [market,null,market==='pve'?'regular':'pve']){
    const data=fixture();data.version=2;data.modelVersion=MODEL_VERSION;data.market=market;
    const item=data.items.output;item.price=150000;item.average=150000;
    const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:100000,offerCount:20}));
    const raw=[4,2,0].map(hours=>({timestamp:now-hours*3600000,priceMin:item.price,offerCount:item.offers}));
    const at=now-10*60000,legacy=summarizeHistory(baseline,item,now,at);
    delete legacy.provenanceVersion;
    legacy.recent=mergeRecentQuotes([...legacy.recent,...raw.map(p=>[p.timestamp,p.priceMin,p.offerCount,1])],item,now);
    const entries=new Map([
      [`snapshot/${market}.json`,data],
      [`signals/${market}.json`,{version:5,entries:{output:{at,summary:legacy}}}],
      [`signal-scan/${market}.json`,{attempts:{output:{at:now,failures:0}}}]
    ]);
    if(cacheMarket)entries.set(`history/${market}/output.json`,{market:cacheMarket,id:'output',at,points:[...baseline,...raw]});
    const store={namespace:crypto.randomUUID(),entries,read:async key=>structuredClone(entries.get(key)||null),write:async(key,value)=>entries.set(key,structuredClone(value))};
    const published=await collectMarketHistory(store,market,1),entry=published.signals.entries.output;
    const signal=analyzeHistorySummary(entry.summary,item,data,profile,now),restored=cacheMarket===market;
    assert.equal(published.modelVersion,MODEL_VERSION);assert.equal(entry.at,at);assert.equal(entry.summary.at,at);
    assert.equal(entry.summary.provenanceVersion,restored?SIGNAL_PROVENANCE_VERSION:0);
    assert.equal(entry.summary.recent.filter(p=>p[0]>=now-4*3600000).length,3);
    assert.equal(signal.short,true);assert.equal(signal.confirmationMode,'history');
    assert.ok(entry.summary.recent.filter(p=>p[0]>=now-4*3600000).every(p=>p[3]===(restored?2:1)));
    assert.equal(entries.get(`signals/${market}.json`).entries.output.summary.provenanceVersion,restored?SIGNAL_PROVENANCE_VERSION:0);
  }
});

test('old low-value summaries migrate from raw cache without widening network discovery',async t=>{
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async()=>assert.fail('A cache-only provenance migration must never download below the discovery floor'));
  for(const hasCache of [true,false]){
    const data=fixture();data.version=2;data.modelVersion=MODEL_VERSION;
    const item=data.items.output;Object.assign(item,{basePrice:4000,price:8000,average:8000,change48:-30});
    const baseline=Array.from({length:7},(_,n)=>({timestamp:now-(n+1)*86400000,priceMin:4000,offerCount:20}));
    const raw=[4,2,0].map(hours=>({timestamp:now-hours*3600000,priceMin:item.price,offerCount:item.offers}));
    const at=now-2*3600000,legacy=summarizeHistory(baseline,item,now,at);
    delete legacy.provenanceVersion;
    legacy.recent=mergeRecentQuotes([...legacy.recent,...raw.map(p=>[p.timestamp,p.priceMin,p.offerCount,1])],item,now);
    const entries=new Map([['snapshot/pve.json',data],['signals/pve.json',{version:5,entries:{output:{at,summary:legacy}}}]]);
    if(hasCache)entries.set('history/pve/output.json',{market:'pve',id:'output',at,points:[...baseline,...raw]});
    const store={namespace:crypto.randomUUID(),entries,read:async key=>structuredClone(entries.get(key)||null),write:async(key,value)=>entries.set(key,structuredClone(value))};
    const published=await collectMarketHistory(store,'pve',1),entry=published.signals.entries.output;
    assert.equal(published.signals.total,0);assert.equal(entry.at,at);assert.equal(entry.summary.at,at);
    assert.equal(entry.summary.provenanceVersion,hasCache?SIGNAL_PROVENANCE_VERSION:0);
    assert.equal(analyzeHistorySummary(entry.summary,item,data,profile,now).short,true);
    if(!hasCache)assert.equal(entries.get('signal-scan/pve.json').attempts.output,undefined);
  }
});
