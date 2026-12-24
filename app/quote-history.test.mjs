import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {localStore} from './local-store.mjs';
import {recordLocalQuotes,readLocalQuotes,mergeQuotePoints} from './quote-history.mjs';
import {collectMarketHistory,history,handleApi} from './data-service.mjs';
import {MODEL_VERSION,summarizeHistory,analyzeHistorySummary} from './model.mjs';
const DAY=86400000,HOUR=3600000,NOW=Date.parse('2026-10-26T12:00:00Z'),id='0123456789abcdef01234567';
function fixture(time=NOW,price=150000,offers=20,market='pve'){
  return {version:2,modelVersion:MODEL_VERSION,market,fetchedAt:new Date(time).toISOString(),rawCount:1,
    flea:{enabled:true,sellOfferFeeRate:.05,sellRequirementFeeRate:.05},traders:{},stations:{},barters:[],crafts:[],tasks:{},
    items:{[id]:{id,name:'Item',types:[],sourceCategories:[],width:1,height:1,stack:1,basePrice:100000,price,offers,scan:new Date(time).toISOString(),buy:[],sell:[]}}};
}
function memoryStore(){
  const entries=new Map();return {namespace:crypto.randomUUID(),entries,read:async key=>structuredClone(entries.get(key)||null),
    write:async(key,value)=>entries.set(key,structuredClone(value)),delete:async key=>entries.delete(key)};
}
async function diskStore(t){
  const directory=await mkdtemp(join(tmpdir(),'tarkov-quote-history-'));
  t.after(async()=>{assert(resolve(directory).startsWith(resolve(tmpdir())+sep+'tarkov-quote-history-'));await rm(directory,{recursive:true,force:true});});
  return {store:localStore(directory),directory};
}
test('server publications build seven-day baselines and confirm saved scans without a history endpoint or visitor',async t=>{
  const {store,directory}=await diskStore(t);let now=NOW-7*DAY;
  t.mock.method(Date,'now',()=>now);t.mock.method(globalThis,'fetch',async()=>assert.fail('No upstream history is required'));
  for(let day=7;day>=1;day--){now=NOW-day*DAY;await store.write('snapshot/pve.json',fixture(now,100000));await collectMarketHistory(store,'pve',0);}
  for(const ago of [4*HOUR,2*HOUR,0]){now=NOW-ago;await store.write('snapshot/pve.json',fixture(now));await collectMarketHistory(store,'pve',0);}
  const restarted=localStore(directory),book=await restarted.read('signals/pve.json'),entry=book.entries[id];
  assert.equal(entry.summary.daily.length,7);assert.equal(entry.at,null);
  const signal=analyzeHistorySummary(entry.summary,fixture().items[id],fixture(),{},NOW);
  assert.equal(signal.short,true);assert.equal(signal.confirmationMode,'history');
  const points=await readLocalQuotes(restarted,'pve',id,NOW);
  assert.equal(points.length,10);assert(points.every(p=>p.source===1));assert.equal(points.at(-1).timestamp,NOW);
});
test('retention waits thirty full days, survives restart and never deletes unrelated data',async t=>{
  const {store,directory}=await diskStore(t),start=Date.parse('2026-09-01T12:00:00Z');
  await store.write('accounts/keep.json',{value:'keep'});
  await recordLocalQuotes(store,fixture(start),start);
  await recordLocalQuotes(store,fixture(start+29*DAY),start+29*DAY);
  assert(await store.read('quote-history/pve/2026-09-01.json'));
  await recordLocalQuotes(store,fixture(start+30*DAY),start+30*DAY);
  assert.equal((await readLocalQuotes(localStore(directory),'pve',id,start+30*DAY)).length,3);
  assert(await store.read('quote-history/pve/2026-09-01.json'),'boundary day is not deleted early');
  await recordLocalQuotes(store,fixture(start+31*DAY),start+31*DAY);
  assert.equal(await store.read('quote-history/pve/2026-09-01.json'),null);
  assert.equal((await readLocalQuotes(localStore(directory),'pve',id,start+31*DAY)).length,3);
  assert.deepEqual(await store.read('accounts/keep.json'),{value:'keep'});
});
test('repeated scans do not renew timestamps, conflicts and low offers do not enter daily baselines, and markets stay isolated',async()=>{
  const store=memoryStore();await recordLocalQuotes(store,fixture(),NOW);
  await recordLocalQuotes(store,fixture(),NOW+HOUR);
  assert.equal((await readLocalQuotes(store,'pve',id,NOW+HOUR)).length,1);
  await recordLocalQuotes(store,fixture(NOW,170000),NOW+HOUR);
  await recordLocalQuotes(store,fixture(NOW+HOUR,100000,1),NOW+HOUR);
  const daily=await recordLocalQuotes(store,fixture(NOW+DAY),NOW+DAY);
  assert.equal(daily[id],undefined);
  assert.equal((await readLocalQuotes(store,'pve',id,NOW+DAY))[0].source,3);
  await recordLocalQuotes(store,fixture(NOW,45000,20,'regular'),NOW);
  await recordLocalQuotes(store,fixture(NOW,60000,20,'pvp-season'),NOW);
  assert.equal((await readLocalQuotes(store,'regular',id,NOW))[0].priceMin,45000);
  assert.equal((await readLocalQuotes(store,'pvp-season',id,NOW))[0].priceMin,60000);
});
test('concurrent archive writers merge observations and reject a lost publication owner',async()=>{
  const store=memoryStore();
  await Promise.all([recordLocalQuotes(store,fixture(NOW-HOUR,100000),NOW),recordLocalQuotes(store,fixture(NOW,150000),NOW)]);
  assert.deepEqual((await readLocalQuotes(store,'pve',id,NOW)).map(p=>p.priceMin),[100000,150000]);
  await assert.rejects(recordLocalQuotes(store,fixture(NOW+HOUR),NOW+HOUR,{assertOwner:async()=>{throw new Error('lease lost');}}),/lease lost/);
  assert.equal((await readLocalQuotes(store,'pve',id,NOW+HOUR)).length,2);
});
test('history merging never upgrades aggregate rows or local scans into raw history certificates',()=>{
  const rows=mergeQuotePoints([{timestamp:NOW-4*HOUR,priceMin:150000,offerCount:20,offerCountAvg:20},
    {timestamp:NOW-2*HOUR,priceMin:150000,offerCount:20,source:1},
    {timestamp:NOW-HOUR,priceMin:null,offerCount:null,source:3}]);
  assert.deepEqual(rows.map(p=>p.source),[0,1,3]);
  const data=fixture(),summary=summarizeHistory(rows,data.items[id],NOW);
  assert.deepEqual(summary.recent.slice(0,3).map(p=>p[3]),[0,1,3]);
  assert.equal(mergeQuotePoints(rows,[{timestamp:NOW-4*HOUR,priceMin:160000,offerCount:20,source:1}])[0].source,1);
});
test('an unchanged published quote does not reread day files, but its completed day still becomes a baseline',async()=>{
  const store=memoryStore(),data=fixture();await recordLocalQuotes(store,data,NOW);
  const read=store.read,reads=[];store.read=async key=>{reads.push(key);return read(key);};
  const daily=await recordLocalQuotes(store,data,NOW+DAY,{previous:data});
  assert.deepEqual(daily[id],[[Math.floor(NOW/DAY),150000]]);
  assert(reads.every(key=>key.endsWith('/index.json')));
});
test('an index-write failure preserves the day file and the next publication repairs its discovery',async()=>{
  const store=memoryStore(),write=store.write;let failed=false;
  store.write=async(key,value)=>{if(key.endsWith('/index.json')&&!failed){failed=true;throw new Error('storage interrupted');}return write(key,value);};
  await assert.rejects(recordLocalQuotes(store,fixture(),NOW),/storage interrupted/);
  assert(await store.read('quote-history/pve/2026-10-26.json'));
  await recordLocalQuotes(store,fixture(),NOW,{previous:fixture()});
  assert.equal((await readLocalQuotes(store,'pve',id,NOW)).length,1);
});
test('the HTTP history path keeps aggregate rows ineligible for scan confirmation',async t=>{
  t.mock.method(Date,'now',()=>NOW);const store=memoryStore();
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{timestamp:NOW-2*HOUR,priceMin:150000,offerCount:20,offerCountMin:10}]}));
  const result=await history(store,'pve',id),summary=summarizeHistory(result.points,fixture().items[id],NOW);
  assert.equal(result.points[0].source,0);assert.equal(summary.recent[0][3],0);
});
test('empty, invalid and failed upstream responses preserve the saved history and cold failures cool down',async t=>{
  t.mock.method(Date,'now',()=>NOW);
  for(const response of [{data:[]},{data:[{timestamp:NOW,priceMin:null}]},{data:[{timestamp:NOW-31*DAY,priceMin:1}]},{}]){
    const store=memoryStore(),key='history/pve/'+id+'.json',old={market:'pve',id,at:NOW-HOUR,points:[{timestamp:NOW-HOUR,priceMin:100000,offerCount:20}]};
    await store.write(key,old);t.mock.method(globalThis,'fetch',async()=>Response.json(response));
    const result=await history(store,'pve',id);
    assert.equal(result.at,old.at);assert.equal(result.points[0].priceMin,100000);assert(result.warning);assert.deepEqual(await store.read(key),old);
  }
  const cold=memoryStore();let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw new Error('offline');});
  await assert.rejects(history(cold,'pve',id));await assert.rejects(history(cold,'pve',id));assert.equal(calls,1);
  await assert.rejects(history(cold,'regular',id));assert.equal(calls,2);
});
test('local history stays available offline and its HTTP validator follows new scans without changing upstream fetch time',async t=>{
  let now=NOW;t.mock.method(Date,'now',()=>now);t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline');});
  const store=memoryStore();await recordLocalQuotes(store,fixture(),NOW);
  const url='http://test/api/history?market=pve&id='+id;
  const first=await handleApi(new Request(url),store),body=await first.json();assert.equal(first.status,200);assert.equal(body.at,null);assert.equal(body.points.length,1);
  now+=HOUR;await recordLocalQuotes(store,fixture(now,180000),now);
  const second=await handleApi(new Request(url,{headers:{'If-None-Match':first.headers.get('etag')}}),store);
  assert.equal(second.status,200);const next=await second.json();assert.equal(next.at,null);assert.equal(next.points.length,2);
});
test('background history scans do not repeatedly read the entire local archive, and sparse local days do not replace existing daily evidence',async t=>{
  let now=NOW-DAY;t.mock.method(Date,'now',()=>now);const store=memoryStore();
  await recordLocalQuotes(store,fixture(now,900000),now);now=NOW;
  await store.write('snapshot/pve.json',fixture());
  const day=Math.floor((NOW-DAY)/DAY);await store.write('signals/pve.json',{entries:{[id]:{at:NOW,summary:{daily:[[day,100000]],recent:[]}}}});
  await collectMarketHistory(store,'pve',0);
  assert.equal((await store.read('signals/pve.json')).entries[id].summary.daily[0][1],100000);
  const read=store.read,keys=[];store.read=async key=>{keys.push(key);return read(key);};
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{timestamp:NOW-HOUR,priceMin:100000,offerCount:20}]}));
  await history(store,'pve',id,{includeLocal:false});assert(!keys.some(key=>key.startsWith('quote-history/')));
});
