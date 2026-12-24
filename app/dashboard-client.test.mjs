import test from 'node:test';
import assert from 'node:assert/strict';
import {createDashboardClient,browserDashboardStore,createHistoryCache,createModelRecovery,createLedgerRecovery} from './dashboard-client.mjs';
const fixture=(market='pve',price=50000)=>({version:2,modelVersion:'test-model',market,snapshot:{market,items:{bulb:{price}}},signals:{entries:{}},ledger:[]});
const storage=()=>{const entries=new Map();return {entries,read:async key=>structuredClone(entries.get(key)),write:async(key,value)=>entries.set(key,structuredClone(value))};};
test('a repeat visit reuses the public bundle and validates with ETag without account cookies',async()=>{
  const store=storage(),requests=[];let count=0;
  const options={store,modelVersion:'test-model',fetcher:async(url,settings)=>{requests.push([url,settings]);return ++count===1?Response.json(fixture(),{headers:{ETag:'W/"one"'}}):new Response(null,{status:304});}};
  const first=createDashboardClient(options),value=await first.load('pve');await new Promise(resolve=>setImmediate(resolve));
  const next=createDashboardClient(options);assert.deepEqual(await next.read('pve'),value);assert.deepEqual(await next.load('pve'),value);
  assert.equal(requests[1][1].headers['If-None-Match'],'W/"one"');assert.equal(requests[1][1].credentials,'omit');
  assert.deepEqual(Object.keys(store.entries.get('pve')).sort(),['etag','savedAt','value']);
});
test('cache rejects wrong markets, incompatible models, future timestamps and old entries',async()=>{
  const now=1700000000000;
  for(const entry of [{value:fixture('regular'),savedAt:now},{value:{...fixture(),modelVersion:'old'},savedAt:now},{value:fixture(),savedAt:now+1},{value:fixture(),savedAt:now-86400000}]){
    const client=createDashboardClient({store:{read:async()=>entry},now:()=>now,modelVersion:'test-model'});
    assert.equal(await client.read('pve'),null);
  }
});
test('a late disk read cannot overwrite newer prices and failed persistence cannot block market display',async()=>{
  let release;const disk=new Promise(resolve=>{release=resolve;});
  const client=createDashboardClient({store:{read:()=>disk,write:async()=>{throw new Error('quota');}},fetcher:async()=>Response.json(fixture('pve',60000))});
  const loading=client.read('pve');await new Promise(resolve=>setImmediate(resolve));
  const current=await client.load('pve');release({value:fixture('pve',40000),savedAt:Date.now()});
  assert.equal((await loading).snapshot.items.bulb.price,60000);assert.equal((await client.read('pve')),current);
});
test('offline recovery retains the last bundle; an unexpected 304 without a bundle retries unconditionally',async()=>{
  const store=storage(),value=fixture();store.entries.set('pve',{value,savedAt:Date.now(),etag:'"known"'});
  const offline=createDashboardClient({store,fetcher:async()=>{throw new Error('offline');}});assert.deepEqual(await offline.read('pve'),value);
  await assert.rejects(offline.load('pve'),/offline/);assert.deepEqual(await offline.read('pve'),value);
  let count=0;const retry=createDashboardClient({store,fetcher:async()=>++count===1?new Response(null,{status:304}):Response.json(value)});
  assert.deepEqual(await retry.load('pve'),value);assert.equal(count,2);
  assert.equal(await browserDashboardStore(null).read('pve'),null);
});

test('history uses reception TTL, LRU capacity and market-specific keys',async()=>{
  let time=1000,calls=0;
  const cache=createHistoryCache({now:()=>time,ttl:300000,maxEntries:2,load:async key=>({key,at:0,call:++calls})});
  const first=await cache.get('pve:a');time+=299999;assert.equal(await cache.get('pve:a'),first);
  time++;assert.notEqual(await cache.get('pve:a'),first);
  await cache.get('regular:a');cache.peek('pve:a');await cache.get('pve:b');
  assert.equal(cache.peek('regular:a'),undefined);assert.ok(cache.peek('pve:a'));
  const fresh=await cache.get('pve:a',{force:true});assert.notEqual(fresh,first);
});
test('cancelled history cannot populate cache even if transport completes late',async()=>{
  let resolve;const cache=createHistoryCache({load:()=>new Promise(done=>{resolve=done;})});
  const pending=cache.get('pve:a');await Promise.resolve();cache.cancel();resolve({points:[]});
  await assert.rejects(pending,{name:'AbortError'});assert.equal(cache.peek('pve:a'),undefined);
});
test('model recovery allows successive releases, blocks repeated pairs, and rejects incompatible persistence',async()=>{
  const entries=new Map(),storage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v)};let reloads=0,writes=0;
  const recover=createModelRecovery({modelVersion:'old',storage,reload:()=>reloads++});
  const client=createDashboardClient({modelVersion:'old',onModelMismatch:recover,store:{write:()=>writes++},fetcher:async()=>Response.json(fixture())});
  await assert.rejects(client.load('pve'),{code:'MODEL_MISMATCH',recovering:true});
  await assert.rejects(client.load('pve'),{code:'MODEL_MISMATCH',recovering:false});
  assert.equal(createModelRecovery({modelVersion:'old',storage,reload:()=>reloads++})('test-model'),false);
  assert.equal(createModelRecovery({modelVersion:'test-model',storage,reload:()=>reloads++})('next-model'),true);
  assert.equal(reloads,2);assert.equal(writes,0);assert.equal(entries.size,1);
});
test('disabled recovery storage reports an actionable mismatch instead of pretending to reload',async()=>{
  let reloads=0;const recover=createModelRecovery({modelVersion:'old',storage:{getItem(){throw new Error('denied');}},reload:()=>reloads++});
  const client=createDashboardClient({modelVersion:'old',onModelMismatch:recover,fetcher:async()=>Response.json(fixture())});
  await assert.rejects(client.load('pve'),{code:'MODEL_MISMATCH',recovering:false});assert.equal(reloads,0);
});
test('expired history remains visible during refresh and after refresh failure without extending TTL',async()=>{
  let time=1000,calls=0;const value={points:[{timestamp:1,priceMin:5}],at:0};
  const cache=createHistoryCache({now:()=>time,load:async()=>{if(++calls>1)throw new Error('offline');return value;}});
  await cache.get('pve:a');time+=300000;assert.equal(cache.peek('pve:a'),value);
  await assert.rejects(cache.get('pve:a'),/offline/);assert.equal(cache.peek('pve:a'),value);
  await assert.rejects(cache.get('pve:a'),/offline/);assert.equal(calls,3);
  time=0;await assert.rejects(cache.get('pve:a'),/offline/);assert.equal(cache.peek('pve:a'),value);
});
test('forced replacement prevents an older late response from overwriting the new history',async()=>{
  const releases=[];const cache=createHistoryCache({load:()=>new Promise(resolve=>releases.push(resolve))});
  const old=cache.get('pve:a');await Promise.resolve();
  const oldRejected=assert.rejects(old,{name:'AbortError'});
  const fresh=cache.get('pve:a',{force:true});await Promise.resolve();
  const latest={points:[{timestamp:20}]};releases[1](latest);assert.equal(await fresh,latest);
  releases[0]({points:[{timestamp:10}]});await oldRejected;
  assert.equal(cache.peek('pve:a'),latest);
});

test('new market batch invalidates closed history and pending responses without affecting other markets',async()=>{
  let calls=0,release;const cache=createHistoryCache({load:async key=>{calls++;if(calls===3)return new Promise(resolve=>{release=resolve;});return {key,call:calls};}});
  const old=await cache.get('pve:a'),regular=await cache.get('regular:a');
  const pending=cache.get('pve:b');await Promise.resolve();
  const rejected=assert.rejects(pending,{name:'AbortError'});
  cache.invalidateMarket('pve');assert.equal(cache.peek('pve:a'),old);
  assert.equal(await cache.get('regular:a'),regular);assert.equal(calls,3);
  const reopened=await cache.get('pve:a');assert.notEqual(reopened,old);assert.equal(calls,4);
  const fresh=await cache.get('pve:b');release({key:'pve:b',call:3});await rejected;
  assert.equal(cache.peek('pve:b'),fresh);assert.equal(calls,5);
});

const splitCore=(revision='cat')=>({...fixture(),transportVersion:1,catalogRevision:revision,ledgerRevision:'led',snapshot:{market:'pve',items:{bulb:{price:60000}}},ledger:undefined});
const catalog=(revision='cat')=>({transportVersion:1,modelVersion:'test-model',market:'pve',revision,snapshot:{market:'pve',traders:[{id:'t'}],items:{bulb:{name:'灯泡',price:1},deleted:{name:'removed'}}}});
test('split core assembles matching catalog, keeps dynamic item membership and does not wait for ledger',async()=>{
  const requests=[],store=storage();
  const client=createDashboardClient({store,modelVersion:'test-model',fetcher:async url=>{requests.push(url);if(url.startsWith('/api/catalog'))return Response.json(catalog());if(url.startsWith('/api/ledger'))return Response.json({transportVersion:1,modelVersion:'test-model',market:'pve',revision:'led',records:[{date:1,rows:{}}]});return Response.json(splitCore());}});
  const value=await client.load('pve');assert.equal(value.snapshot.items.bulb.name,'灯泡');assert.equal(value.snapshot.items.bulb.price,60000);assert.equal(value.snapshot.items.deleted,undefined);assert.equal(value.ledger,null);assert.equal(requests.length,2);
  await client.load('pve');assert.equal(requests.filter(url=>url.startsWith('/api/catalog')).length,1);
  assert.equal((await client.ledger(value)).length,1);await client.ledger(value);assert.equal(requests.filter(url=>url.startsWith('/api/ledger')).length,1);
  await new Promise(resolve=>setImmediate(resolve));
  const next=createDashboardClient({store,modelVersion:'test-model',fetcher:async()=>Response.json(splitCore())});assert.equal((await next.load('pve')).snapshot.items.bulb.name,'灯泡');
});
test('dependency conflict retries core once then falls back to legacy with bounded requests',async()=>{
  const requests=[];const client=createDashboardClient({store:storage(),fetcher:async url=>{requests.push(url);if(url.startsWith('/api/catalog'))return Response.json({code:'TRANSPORT_REVISION_MISMATCH'},{status:409});return Response.json(url.includes('transport=split')?splitCore():fixture());}});
  assert.deepEqual(await client.load('pve'),fixture());assert.equal(requests.length,5);
});
test('missing catalog falls back to old bundle and cancellation cannot populate public cache',async()=>{
  let calls=0;const client=createDashboardClient({store:storage(),fetcher:async url=>{calls++;return url.startsWith('/api/catalog')?Response.json({error:'missing'},{status:404}):Response.json(url.includes('transport=split')?splitCore():fixture());}});
  assert.deepEqual(await client.load('pve'),fixture());assert.equal(calls,3);
  const controller=new AbortController(),store=storage();let release;
  const late=createDashboardClient({store,fetcher:async url=>url.startsWith('/api/catalog')?new Promise(resolve=>release=resolve):Response.json(splitCore())});
  const pending=late.load('pve',{signal:controller.signal});while(!release)await new Promise(resolve=>setImmediate(resolve));controller.abort();release(Response.json(catalog()));await assert.rejects(pending,{name:'AbortError'});assert.equal(await late.read('pve'),null);
});
test('split collection resolves catalog while keeping archive separate',async()=>{
  const client=createDashboardClient({store:storage(),fetcher:async url=>Response.json(url.startsWith('/api/catalog')?catalog():{market:'pve',status:'updated',dashboard:splitCore()})});
  const value=await client.collect('pve');assert.equal(value.dashboard.snapshot.items.bulb.name,'灯泡');assert.equal(value.dashboard.ledger,null);
});

test('archive conflict recovery waits for idle, reads core once and cancels on a newer batch',()=>{
  let busy=true,calls=0,nextId=0;const timers=new Map();
  const recovery=createLedgerRecovery({isBusy:()=>busy,refresh:()=>calls++,schedule:fn=>{timers.set(++nextId,fn);return nextId;},cancel:id=>timers.delete(id)});
  const tick=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn();};
  assert.equal(recovery.request('pve:model:old'),true);tick();assert.equal(calls,0);assert.equal(timers.size,1);
  busy=false;tick();assert.equal(calls,1);assert.equal(recovery.request('pve:model:old'),false);assert.equal(timers.size,0);
  recovery.request('pve:model:next');const late=timers.values().next().value;recovery.cancel();late();assert.equal(calls,1);assert.equal(timers.size,0);
  assert.equal(recovery.request('regular:model:old'),true);tick();assert.equal(calls,2);
});
const tooLarge=()=>Response.json({code:'TRANSPORT_CAPACITY_EXCEEDED'},{status:413});
test('explicit capacity errors fall back once, including collect without another collection',async()=>{
  for(const mode of ['core','collect','catalog','ledger']){
    const calls=[];const client=createDashboardClient({store:storage(),fetcher:async url=>{calls.push(url);if(!url.includes('transport=split'))return Response.json(fixture());if(mode==='core'||mode==='collect'&&url.startsWith('/api/collect')||mode==='catalog'&&url.startsWith('/api/catalog')||mode==='ledger'&&url.startsWith('/api/ledger'))return tooLarge();return Response.json(url.startsWith('/api/catalog')?catalog():splitCore());}});
    const collection=mode==='collect'?await client.collect('pve'):null;if(collection)assert.equal(collection.status,'recovered');
    const value=mode==='collect'?collection.dashboard:mode==='ledger'?await client.ledger(splitCore()):await client.load('pve');
    assert.deepEqual(mode==='ledger'?value:value.ledger,[]);assert.equal(calls.filter(url=>url.startsWith('/api/collect')).length,mode==='collect'?1:0);assert.equal(calls.filter(url=>!url.includes('transport=split')).length,1);
  }
  let calls=0;const client=createDashboardClient({store:storage(),fetcher:async()=>{calls++;return tooLarge();}});await assert.rejects(client.load('pve'),{status:413});assert.equal(calls,2);
  calls=0;const denied=createDashboardClient({store:storage(),fetcher:async()=>{calls++;return Response.json({code:'FORBIDDEN'},{status:403});}});await assert.rejects(denied.load('pve'),{status:403});assert.equal(calls,1);
});
test('matching but incomplete catalog storage is refetched unconditionally and malformed response rejected',async()=>{
  const store=storage();store.entries.set('catalog:pve',{value:{...catalog(),snapshot:{items:{}}},savedAt:Date.now()});let settings;
  const client=createDashboardClient({store,fetcher:async(url,options)=>{if(url.startsWith('/api/catalog')){settings=options;return Response.json(catalog());}return Response.json(splitCore());}});
  assert.equal((await client.load('pve')).snapshot.items.bulb.name,'灯泡');assert.equal(settings.cache,'reload');assert.equal(settings.headers,undefined);
  const broken=createDashboardClient({store:storage(),fetcher:async url=>Response.json(url.startsWith('/api/catalog')?{...catalog(),snapshot:{items:{bulb:{}}}}:splitCore())});await assert.rejects(broken.load('pve'),/资料不完整/);
});
