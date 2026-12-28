import test from 'node:test';
import assert from 'node:assert/strict';
import {splitDashboard,dependency} from './dashboard-transport.mjs';
const now=Date.parse('2026-10-31T12:00:00Z');
const fixture=()=>({version:2,modelVersion:'m',market:'pve',revision:'r',snapshot:{market:'pve',items:{a:{id:'a',name:'鍚嶅瓧',width:2,price:12,basePrice:3,scan:'scan',futureField:7}},traders:{t:{}},stations:{},tasks:{},crafts:[1],flea:{}},signals:{entries:{a:{summary:{recent:[[1,null,null,3]]}}}},ledger:[{date:'2026-10-30',rows:{a:{version:'v',count:4,min:8,sum:40}}},{date:'2026-10-31',rows:{}},{date:'2026-09-30',rows:{}}]});
test('catalog recombines exactly, keeps unknown fields dynamic and preserves signals',()=>{
 const store={},full=fixture(),core=splitDashboard(store,full,now),catalog=dependency(store,'catalog','pve',core.catalogRevision);
 const items=Object.fromEntries(Object.entries(core.snapshot.items).map(([id,v])=>[id,{...catalog.snapshot.items[id],...v}]));
 assert.deepEqual({...catalog.snapshot,...core.snapshot,items},full.snapshot);assert.equal(core.signals,full.signals);assert.equal(core.ledger,undefined);assert.equal(core.snapshot.items.a.futureField,7);assert.equal(core.snapshot.items.a.basePrice,3);
 assert.deepEqual(dependency(store,'ledger','pve',core.ledgerRevision).records,[{date:'2026-10-30',rows:{a:{version:'v',count:4,min:8}}}]);
});
test('trader resets update immediately without invalidating the item catalog',()=>{
 const store={},a=fixture(),b=fixture();b.snapshot.traders.t.resetTime='2026-10-31T14:00:00Z';
 const first=splitDashboard(store,a,now),second=splitDashboard(store,b,now);
 assert.equal(first.catalogRevision,second.catalogRevision);
 assert.deepEqual(second.snapshot.traders,b.snapshot.traders);
 assert.equal(dependency(store,'catalog','pve',first.catalogRevision).snapshot.traders,undefined);
});
test('price changes do not change dependency versions, catalog changes do; stores and markets isolate',()=>{
 const store={},a=fixture(),first=splitDashboard(store,a,now),b=structuredClone(a);b.snapshot.items.a.price++;
 const second=splitDashboard(store,b,now);assert.equal(second.catalogRevision,first.catalogRevision);assert.equal(second.ledgerRevision,first.ledgerRevision);
 const renamed=structuredClone(b);renamed.snapshot.items.a.name='new';const third=splitDashboard(store,renamed,now);assert.notEqual(third.catalogRevision,first.catalogRevision);assert.ok(dependency(store,'catalog','pve',first.catalogRevision));assert.equal(dependency({},'catalog','pve',third.catalogRevision),null);assert.equal(dependency(store,'catalog','regular',third.catalogRevision),null);
 const c=structuredClone(b);c.snapshot.items.a.name='third';splitDashboard(store,c,now);assert.equal(dependency(store,'catalog','pve',first.catalogRevision),null);
});

import {handleApi} from './data-service.mjs';
import {makeDashboard} from './dashboard.mjs';
import {MODEL_VERSION} from './model.mjs';
test('split HTTP dependencies support ETag and 409; default dashboard remains compatible',async()=>{
 const entries=new Map(),store={read:async k=>entries.get(k)||null};
 const full=fixture();full.snapshot.modelVersion=MODEL_VERSION;full.snapshot.flea={};full.snapshot.items.a.types=[];full.snapshot.items.a.sell=[];full.snapshot.items.a.buy=[];
 const ready={...makeDashboard(full.snapshot,{entries:{}},{records:full.ledger}),revision:'rev',priceRevision:'p'};
 entries.set('dashboard/pve.json',ready);entries.set('market-status/pve.json',{revision:'rev'});
 store.update=async(k,fn)=>{const value=fn(entries.get(k)||null);if(value!==null)entries.set(k,value);};
 entries.set('refresh-lease/pve.json',{version:2,nextAllowedAt:Date.now()+60000,expiresAt:0});
 const get=(path,headers={})=>handleApi(new Request('https://example.test'+path,{headers}),store);
 const legacy=await (await get('/api/dashboard')).json();assert.ok(Array.isArray(legacy.ledger));
 const collected=await (await get('/api/collect?transport=split')).json();assert.equal(collected.dashboard.transportVersion,1);assert.equal(collected.dashboard.ledger,undefined);
 const core=await (await get('/api/dashboard?transport=split')).json();assert.equal(core.transportVersion,1);assert.equal(core.ledger,undefined);
 for(const [kind,rev] of [['catalog',core.catalogRevision],['ledger',core.ledgerRevision]]){
  const path=`/api/${kind}?transport=split&revision=${rev}`,res=await get(path);assert.equal(res.status,200);
  assert.equal((await get(path,{'If-None-Match':res.headers.get('etag')})).status,304);
  assert.equal((await get(`/api/${kind}?transport=split&revision=missing`)).status,409);
 }
});

test('31 dates expose only 30 completed dates',()=>{
 const full=fixture(),rows=full.ledger[0].rows;full.ledger=Array.from({length:31},(_,i)=>({date:new Date(now-i*86400000).toISOString().slice(0,10),rows}));
 const store={},core=splitDashboard(store,full,now);assert.equal(dependency(store,'ledger','pve',core.ledgerRevision).records.length,30);assert.equal(core.signals,full.signals);
});
test('capacity is bounded and old market dependencies can be evicted',()=>{
 const full=fixture();full.snapshot.items.a.name='x'.repeat(17*1024*1024);assert.throws(()=>splitDashboard({},full,now),{code:'TRANSPORT_CAPACITY_EXCEEDED'});
 const store={},versions=[];
 for(const market of ['pve','regular','pvp-season'])for(let i=0;i<2;i++){
 const d=fixture();d.market=market;d.snapshot.market=market;d.snapshot.items.a.name=String(i)+'x'.repeat(9*1024*1024);const core=splitDashboard(store,d,now);versions.push([market,core.catalogRevision]);}
 assert.equal(dependency(store,'catalog',...versions[0]),null);assert.ok(dependency(store,'catalog',...versions.at(-1)));
});

test('reused current catalog is touched before a new ledger evicts older dependencies',()=>{
 const store={},large='x'.repeat(10*1024*1024),seed=fixture();seed.snapshot.items.a.name=large;
 const first=splitDashboard(store,seed,now);
 for(const market of ['regular','pvp-season']){
 const d=fixture();d.market=market;d.snapshot.items.a.name=large;d.ledger[0].rows.a.version=large;splitDashboard(store,d,now);
 }
 const updated=structuredClone(seed);updated.ledger[0].rows.a.version=large;
 const core=splitDashboard(store,updated,now);assert.equal(core.catalogRevision,first.catalogRevision);
 assert.ok(dependency(store,'catalog','pve',core.catalogRevision));assert.ok(dependency(store,'ledger','pve',core.ledgerRevision));
});
