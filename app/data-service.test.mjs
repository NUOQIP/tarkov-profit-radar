import test from 'node:test';
import assert from 'node:assert/strict';
import { recordDay,handleApi,r2Store,snapshot,refreshMarket,marketStatus,history } from './data-service.mjs';
import { MODEL_VERSION,normalizeSnapshot } from './model.mjs';
import { makeDashboard } from './dashboard.mjs';
import { SPT_CHECK_KEY } from './spt-upstream.mjs';
import { SPT_SOURCE } from './spt-rarity.mjs';
const now=Date.parse('2026-10-21T03:00:00Z');
function memoryStore(){
  const entries=new Map();
  return {namespace:crypto.randomUUID(),entries,read:async k=>structuredClone(entries.get(k)||null),write:async(k,v)=>entries.set(k,structuredClone(v))};
}
const fixture=()=>({market:'pve',flea:{enabled:true,sellOfferFeeRate:.05,sellRequirementFeeRate:.05},traders:{t:{id:'t',name:'t'}},stations:{},barters:[],crafts:[],items:{
  a:{id:'a',name:'a',types:[],price:100000,average:100000,basePrice:100000,offers:10,scan:new Date(now-100000).toISOString(),fleaLevel:15,width:1,height:1,stack:1,buy:[{trader:'t',priceRUB:150000,currency:'RUB',minTraderLevel:1}],sell:[]}
}});
test('ledger records losing routes and deduplicates repeated collection within an hour',async()=>{
  const store=memoryStore(),data=fixture();await recordDay(store,data,now);await recordDay(store,data,now+10000);
  const day=await store.read('ledger/pve/2026-10-21.json'),row=day.rows['buy-a-0'];
  assert.equal(row.count,1);assert.equal(row.positive,0);assert.equal(row.min,-57000);
});
test('public API validates market, item ID and method before contacting source',async()=>{
  const store=memoryStore();
  for(const [path,method,status] of [['/api/snapshot?market=invalid','GET',400],['/api/history?id=../../secret','GET',400],['/api/collect','POST',405],['/api/health','GET',200]]){
    const result=await handleApi(new Request('https://radar.example'+path,{method}),store);assert.equal(result.status,status);
  }
  assert.equal(store.entries.size,0);
});

test('SPT check results and operations are not exposed through the player API',async()=>{
  const store=memoryStore();
  const at=new Date().toISOString(),later=new Date(Date.now()+600000).toISOString();
  await store.write(SPT_CHECK_KEY,{latest:{commit:SPT_SOURCE.commit,date:at},checkedAt:at,nextCheckAt:later,nextManualAt:later});
  for(const path of ['/api/spt-status','/api/spt-check']){
    const result=await handleApi(new Request('https://radar.example'+path),store);
    assert.equal(result.status,404);
    assert.deepEqual(await result.json(),{error:'接口不存在'});
  }
  assert.equal(store.entries.size,1);
  assert.equal((await store.read(SPT_CHECK_KEY)).checkedAt,at);
});

test('craft ledger stores net money per batch with the same full-progress fee basis as the UI',async()=>{
  const store=memoryStore(),data=fixture();data.stations={s:{id:'s',slug:'workbench'}};
  data.crafts=[{id:'batch',station:'s',level:3,duration:36000,productItem:{item:'a',count:2},requiredItems:[]}];
  await recordDay(store,data,now);
  const day=await store.read('ledger/pve/2026-10-21.json');
  assert.equal(day.rows['craft-batch'].min,186000);
});

test('R2 ledger update retries a concurrent writer without dropping its observations',async()=>{
  let value=null,revision=0,conflict=true;
  const bucket={
    async get(){const copy=structuredClone(value),etag=String(revision);return copy?{etag,json:async()=>copy}:null;},
    async put(key,body,options){
      if(conflict){conflict=false;value={hours:[1]};revision++;return null;}
      assert.equal(options.onlyIf.etagMatches,String(revision));
      value=JSON.parse(body);revision++;return {etag:String(revision)};
    }
  };
  await r2Store(bucket).update('test.json',old=>({hours:[...(old?.hours||[]),2]}));
  assert.deepEqual(value.hours,[1,2]);
});

test('a stalled hosted request cannot hold a later request behind its I/O promise',async()=>{
  const data={...fixture(),version:2,modelVersion:MODEL_VERSION,profileMetadataVersion:2,imageVersion:1,categoryMetadataVersion:1,market:'regular',fetchedAt:new Date().toISOString()};
  let release,reads=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const bucket={async get(){reads++;if(reads===1)await gate;return {json:async()=>structuredClone(data)};}};
  const first=snapshot(r2Store(bucket),'regular');
  let timer;
  try{
    const next=await Promise.race([
      snapshot(r2Store(bucket),'regular'),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('later request joined stalled request')),150);})
    ]);
    assert.equal(next.market,'regular');assert.equal(reads,2);
  }finally{clearTimeout(timer);release();await first;}
});

// All collection regressions use public-source shaped fixtures, isolated
// stores and a virtual clock. No test needs the real upstream or runtime data.
function priceFixture(market='pve',{staticCache=true}={}){
  const store=memoryStore(),parts={
    items:{data:{items:{a:{id:'a',name:'a',normalizedName:'a',types:['barter'],width:1,height:1,
      basePrice:100000,lastLowPrice:100000,avg24hPrice:100000,lastOfferCount:12,lastScan:new Date(now-60000).toISOString()}},fleaMarket:fixture().flea}},
    traders:{data:{}},barters:{data:[]},crafts:{data:[]},items_zh:{data:{}},items_en:{data:{}},hideout:{data:{}},tasks:{data:{tasks:{}}},tasks_zh:{data:{}}
  };
  const old=normalizeSnapshot(parts,market,new Date(now-300000).toISOString());
  const ready={...makeDashboard(old,{entries:{}},{records:[]},now),revision:'previous',priceRevision:'previous',sourceFetchedAt:old.fetchedAt,publishedAt:old.fetchedAt};
  store.entries.set(`snapshot/${market}.json`,old);store.entries.set(`dashboard/${market}.json`,ready);
  store.entries.set(`market-status/${market}.json`,{market,revision:ready.revision,sourceFetchedAt:old.fetchedAt});
  if(staticCache)for(const name of ['items_zh','items_en','hideout','tasks','tasks_zh'])store.entries.set(`source/${market}/${name}.json`,{at:now,value:parts[name]});
  const writes=[],write=store.write;store.write=async(key,value)=>{writes.push(key);return write(key,value);};
  return {store,parts,old,writes};
}
function priceClock(t){
  t.mock.timers.enable({apis:['setTimeout','Date'],now});
  const logs=[];t.mock.method(console,'warn',line=>logs.push(JSON.parse(line)));return logs;
}
async function priceUntil(predicate,message){
  for(let index=0;index<100&&!predicate();index++)await new Promise(resolve=>setImmediate(resolve));
  assert.ok(predicate(),message);
}
const priceEndpoint=url=>new URL(url).pathname.split('/').slice(1);
test('one owned collection records one diagnostic round; cooldowns do not inflate totals',async t=>{
  priceClock(t);t.mock.method(console,'info',()=>{});
  const {store,parts}=priceFixture();let broken=false;
  t.mock.method(globalThis,'fetch',async url=>broken?new Response(null,{status:400}):Response.json(parts[priceEndpoint(url)[1]]));
  const results=await Promise.all([refreshMarket(store,'pve'),refreshMarket(store,'pve')]);
  assert(results.every(result=>result.status==='updated'));
  let state=await store.read('collection-status/pve.json');assert.equal(state.runs,1);assert.equal(state.successes,1);
  assert.equal(state.recent[0].sourceFetchedAt,results[0].sourceFetchedAt);
  assert.equal((await refreshMarket(store,'pve')).status,'cooldown');assert.equal((await store.read('collection-status/pve.json')).runs,1);
  t.mock.timers.tick(60000);broken=true;assert.equal((await refreshMarket(store,'pve')).status,'failed');
  state=await store.read('collection-status/pve.json');assert.equal(state.runs,2);assert.equal(state.failures,1);assert.equal(state.consecutiveFailures,1);
  assert.equal(state.lastFailure.failure.httpStatus,400);assert.equal(state.lastFailure.sourceFetchedAt,results[0].sourceFetchedAt);
  t.mock.timers.tick(60000);broken=false;await refreshMarket(store,'pve');
  state=await store.read('collection-status/pve.json');assert.equal(state.runs,3);assert.equal(state.consecutiveFailures,0);assert(state.lastFailure);
});
function delayedPriceBody(value,signal,delay,onStart=()=>{}){
  return {ok:true,status:200,json:()=>{
    onStart();return new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);};
      const cancel=()=>{cleanup();reject(signal.reason);};
      const timer=setTimeout(()=>{cleanup();resolve(structuredClone(value));},delay);
      signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
    });
  }};
}

test('items can finish a slow body after 15 seconds within the 30 second request budget',async t=>{
  const logs=priceClock(t),{store,parts}=priceFixture();let started=false,calls=0;
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    const [,name]=priceEndpoint(url);calls++;
    return name==='items'?delayedPriceBody(parts[name],signal,20000,()=>{started=true;}):Response.json(parts[name]);
  });
  const work=refreshMarket(store,'pve');await priceUntil(()=>started,'items body must start');
  t.mock.timers.tick(15001);await new Promise(resolve=>setImmediate(resolve));assert.equal(logs.length,0);
  t.mock.timers.tick(4999);const result=await work;
  assert.equal(result.status,'updated');assert.equal(calls,4);assert.equal(logs.length,0);
  assert.equal(result.sourceFetchedAt,new Date(now+20000).toISOString());
});

for(const [endpoint,budget] of [['items',30000],['traders',15000]])test(`${endpoint} times out while reading the body, retries once and recovers`,async t=>{
  const logs=priceClock(t),{store,parts}=priceFixture();let calls=0,bodyStarted=false;
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    const [,name]=priceEndpoint(url);
    if(name!==endpoint)return Response.json(parts[name]);
    calls++;return calls===1?delayedPriceBody(parts[name],signal,60000,()=>{bodyStarted=true;}):Response.json(parts[name]);
  });
  const work=refreshMarket(store,'pve');await priceUntil(()=>bodyStarted,'slow body must start');
  t.mock.timers.tick(budget);await priceUntil(()=>logs.some(row=>row.errorType==='timeout'),'body timeout must be recorded');
  assert.equal(calls,1);t.mock.timers.tick(999);assert.equal(calls,1);
  t.mock.timers.tick(1);const result=await work;
  assert.equal(result.status,'updated');assert.equal(calls,2);
  assert.ok(logs.some(row=>row.endpoint===endpoint&&row.stage==='body'&&row.attempt===1&&row.errorType==='timeout'&&row.httpStatus===200));
  assert.ok(logs.some(row=>row.event==='request_recovered'&&row.attempt===2));
});

test('a transient connection failure gets one retry without leaking its error text',async t=>{
  const logs=priceClock(t),{store,parts}=priceFixture();let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);
    if(name==='items'&&++calls===1)throw new TypeError('private-token-and-path',{cause:Object.assign(new Error('private-token-and-path'),{code:'ECONNRESET'})});
    return Response.json(parts[name]);
  });
  const work=refreshMarket(store,'pve');await priceUntil(()=>logs.some(row=>row.errorType==='connection'),'connection failure must be classified');
  t.mock.timers.tick(1000);assert.equal((await work).status,'updated');assert.equal(calls,2);
  assert.ok(!JSON.stringify(logs).includes('private-token-and-path'));
  for(const row of logs)assert.deepEqual(Object.keys(row).sort(),['event','market','endpoint','stage','elapsedMs','attempt','errorType','httpStatus'].sort());
});

test('retry waits release request slots so both markets can make progress',async t=>{
  priceClock(t);const fixtures={pve:priceFixture('pve'),regular:priceFixture('regular')},calls=new Map();
  t.mock.method(globalThis,'fetch',async url=>{
    const [market,name]=priceEndpoint(url),key=`${market}/${name}`,count=(calls.get(key)||0)+1;calls.set(key,count);
    return count===1?new Response(null,{status:503,headers:{'Retry-After':'5'}}):Response.json(fixtures[market].parts[name]);
  });
  const work=Promise.all(Object.entries(fixtures).map(([market,{store}])=>refreshMarket(store,market)));
  await priceUntil(()=>calls.size===6,'six dynamic requests must start while their first retries wait outside the four slots');
  assert.ok([...calls.values()].every(count=>count===1));
  t.mock.timers.tick(5000);await priceUntil(()=>calls.has('pve/crafts')&&calls.has('regular/crafts'),'both markets must reach crafts');
  t.mock.timers.tick(5000);const results=await work;
  assert.ok(results.every(result=>result.status==='updated'));assert.equal(calls.size,8);
  assert.ok([...calls.values()].every(count=>count===2));
});

test('persistent source failure preserves the last snapshot and a later round recovers',async t=>{
  const logs=priceClock(t),{store,parts,old,writes}=priceFixture();let broken=true,calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);if(name==='items'){calls++;if(broken)return new Response(null,{status:504});}
    return Response.json(parts[name]);
  });
  const first=refreshMarket(store,'pve');await priceUntil(()=>calls===1&&logs.length>0,'first failure must finish');
  t.mock.timers.tick(1000);const failed=await first;
  assert.equal(failed.status,'failed');assert.equal(calls,2);assert.equal(failed.sourceFetchedAt,old.fetchedAt);
  assert.equal((await store.read('snapshot/pve.json')).fetchedAt,old.fetchedAt);
  assert.ok(!writes.some(key=>key.startsWith('source/')||key==='snapshot/pve.json'));
  assert.equal((await store.read('refresh-lease/pve.json')).failures,1);
  broken=false;t.mock.timers.tick(59999);assert.equal((await refreshMarket(store,'pve')).status,'cooldown');assert.equal(calls,2);
  t.mock.timers.tick(1);assert.equal((await refreshMarket(store,'pve')).status,'updated');assert.equal(calls,3);
  assert.equal((await store.read('refresh-lease/pve.json')).failures,0);
});

for(const [label,seconds,header] of [
  ['seconds',120,'120'],['HTTP date',180,new Date(now+180000).toUTCString()],['exact deadline',90,'90']
])test(`429 Retry-After ${label} beyond the remaining budget persists across a later caller`,async t=>{
  priceClock(t);const {store,parts,old}=priceFixture();let limited=true,calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);if(name==='items'){calls++;if(limited)return new Response(null,{status:429,headers:{'Retry-After':header}});}
    return Response.json(parts[name]);
  });
  const failed=await refreshMarket(store,'pve');assert.equal(failed.status,'failed');assert.equal(calls,1);
  assert.equal(failed.sourceFetchedAt,old.fetchedAt);assert.equal(failed.retryAfterMs,seconds*1000);
  assert.equal((await store.read('refresh-lease/pve.json')).upstreamRetryAt,now+seconds*1000);
  t.mock.timers.tick(60000);const nextCaller={...store};
  assert.equal((await refreshMarket(nextCaller,'pve')).status,'cooldown');assert.equal(calls,1);
  limited=false;t.mock.timers.tick((seconds-60)*1000);
  assert.equal((await refreshMarket(nextCaller,'pve')).status,'updated');assert.equal(calls,2);
});

test('429 within the remaining budget waits for Retry-After then retries once',async t=>{
  const logs=priceClock(t),{store,parts}=priceFixture();let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);
    if(name==='items'&&++calls===1)return new Response(null,{status:429,headers:{'Retry-After':'5'}});
    return Response.json(parts[name]);
  });
  const work=refreshMarket(store,'pve');await priceUntil(()=>logs.some(row=>row.httpStatus===429),'429 must be observed');
  await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(4999);assert.equal(calls,1);
  t.mock.timers.tick(1);assert.equal((await work).status,'updated');assert.equal(calls,2);
});

for(const header of ['2147484','9'.repeat(400)])test(`oversized Retry-After (${header.length} digits) keeps a finite cooldown and caps scheduler delay`,async t=>{
  priceClock(t);const {store,parts}=priceFixture();let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);if(name==='items'){calls++;return new Response(null,{status:429,headers:{'Retry-After':header}});}
    return Response.json(parts[name]);
  });
  const result=await refreshMarket(store,'pve'),lease=await store.read('refresh-lease/pve.json');
  assert.equal(result.status,'failed');assert.equal(calls,1);assert.equal(result.retryAfterMs,2**31-1);
  assert.ok(Number.isFinite(lease.upstreamRetryAt));assert.ok(lease.upstreamRetryAt>now+2**31-1);
  assert.equal((await marketStatus(store,'pve')).retryAfterMs,2**31-1);
  t.mock.timers.tick(60000);assert.equal((await refreshMarket({...store},'pve')).status,'cooldown');assert.equal(calls,1);
});

for(const failure of [400,401,404,501,'parse','shape'])test(`${failure} does not retry or replace the previous quote time`,async t=>{
  const logs=priceClock(t),{store,parts,old}=priceFixture();let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const [,name]=priceEndpoint(url);if(name!=='items')return Response.json(parts[name]);calls++;
    if(typeof failure==='number')return new Response(null,{status:failure});
    if(failure==='shape')return Response.json({data:null});
    return {ok:true,status:200,json:async()=>{throw new SyntaxError('private-response-content');}};
  });
  const result=await refreshMarket(store,'pve');assert.equal(result.status,'failed');assert.equal(calls,1);
  assert.equal(result.sourceFetchedAt,old.fetchedAt);assert.equal((await store.read('snapshot/pve.json')).fetchedAt,old.fetchedAt);
  const final=logs.find(row=>row.event==='round_failed');assert.equal(final.endpoint,'items');assert.equal(final.attempt,1);
  assert.equal(final.stage,typeof failure==='number'?'response':'parse');assert.ok(!JSON.stringify(logs).includes('private-response-content'));
});

test('a failed batch cancels and settles sibling bodies before returning with no later source writes',async t=>{
  const logs=priceClock(t),{store,parts,writes}=priceFixture();let failItems,bodyStarted=false,bodyCancelled=false,bodySettled=false,returned=false;
  const itemGate=new Promise(resolve=>{failItems=resolve;});
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    const [,name]=priceEndpoint(url);
    if(name==='items'){await itemGate;return new Response(null,{status:404});}
    if(name==='traders')return {ok:true,status:200,json:()=>new Promise((resolve,reject)=>{
      bodyStarted=true;signal.addEventListener('abort',()=>{bodyCancelled=true;setTimeout(()=>{bodySettled=true;reject(signal.reason);},50);},{once:true});
    })};
    return Response.json(parts[name]);
  });
  const work=refreshMarket(store,'pve').then(result=>{returned=true;return result;});
  await priceUntil(()=>bodyStarted,'sibling body must start');failItems();
  await priceUntil(()=>bodyCancelled,'sibling must be cancelled');assert.equal(returned,false);assert.equal(bodySettled,false);
  t.mock.timers.tick(50);assert.equal((await work).status,'failed');assert.equal(bodySettled,true);
  assert.ok(!writes.some(key=>key.startsWith('source/')||key==='snapshot/pve.json'));
  const settledWrites=writes.length;t.mock.timers.tick(120000);await new Promise(resolve=>setImmediate(resolve));assert.equal(writes.length,settledWrites);
  assert.ok(logs.some(row=>row.event==='request_cancelled'&&row.endpoint==='traders'&&row.errorType==='batch_cancelled'));
  assert.ok(logs.some(row=>row.event==='round_failed'&&row.endpoint==='items'&&row.errorType==='http'));
});

test('the round deadline includes request queue time and expired queued work never fetches',async t=>{
  const logs=priceClock(t),{store,parts,writes}=priceFixture('pve',{staticCache:false}),read=store.read,calls=[];let delayedReads=0;
  store.read=async key=>{
    if(key.startsWith('source/')){delayedReads++;await new Promise(resolve=>setTimeout(resolve,80000));}
    return read(key);
  };
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    const [,name]=priceEndpoint(url);calls.push(name);return delayedPriceBody(parts[name],signal,60000);
  });
  const work=refreshMarket(store,'pve');await priceUntil(()=>delayedReads===6,'first source batch must wait inside the round budget');
  t.mock.timers.tick(80000);await priceUntil(()=>calls.length===4,'only four request slots may start');
  t.mock.timers.tick(10000);assert.equal((await work).status,'failed');assert.equal(calls.length,4);
  assert.ok(logs.some(row=>row.errorType==='round_deadline'&&row.stage==='request_queue'&&row.attempt===0));
  assert.ok(!writes.some(key=>key.startsWith('source/')||key==='snapshot/pve.json'));
  t.mock.timers.tick(120000);await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,4);
});

test('the 90 second budget starts before the price job queue and expired jobs never fetch',async t=>{
  const logs=priceClock(t),fixtures={pve:priceFixture('pve'),regular:priceFixture('regular'),'pvp-season':priceFixture('pvp-season')},calls=new Map();
  for(const market of ['pve','regular'])fixtures[market].store.entries.set(`publication-lease/${market}.json`,{token:'another-publisher',expiresAt:now+300000});
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    const [market,name]=priceEndpoint(url),key=`${market}/${name}`,count=(calls.get(key)||0)+1;calls.set(key,count);
    if(name==='items'&&count===1)return new Response(null,{status:503,headers:{'Retry-After':'20'}});
    return name==='items'?delayedPriceBody(fixtures[market].parts[name],signal,20000):Response.json(fixtures[market].parts[name]);
  });
  const owners=['pve','regular'].map(market=>refreshMarket(fixtures[market].store,market));
  await priceUntil(()=>calls.has('pve/barters')&&calls.has('regular/barters'),'both price slots must be occupied');
  const queued=refreshMarket(fixtures['pvp-season'].store,'pvp-season');
  await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(20000);
  await priceUntil(()=>calls.get('pve/items')===2&&calls.get('regular/items')===2,'owners must enter their second body read');
  t.mock.timers.tick(20000);
  await priceUntil(()=>fixtures.pve.store.entries.get('snapshot/pve.json').fetchedAt===new Date(now+40000).toISOString()&&
    fixtures.regular.store.entries.get('snapshot/regular.json').fetchedAt===new Date(now+40000).toISOString(),'owners must wait for publication');
  await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(50000);
  assert.equal((await queued).status,'failed');assert.ok(![...calls.keys()].some(key=>key.startsWith('pvp-season/')));
  assert.ok(logs.some(row=>row.market==='pvp-season'&&row.event==='round_failed'&&row.errorType==='round_deadline'&&row.stage==='price_queue'));
  for(const market of ['pve','regular'])fixtures[market].store.entries.set(`publication-lease/${market}.json`,{token:null,expiresAt:0});
  t.mock.timers.tick(500);await Promise.all(owners);
  assert.ok(![...calls.keys()].some(key=>key.startsWith('pvp-season/')));
});

test('a lease that expires before source commit cannot replace any source or snapshot',async t=>{
  const logs=priceClock(t),{store,parts,old,writes}=priceFixture(),read=store.read;let leaseReads=0;
  store.read=async key=>{
    if(key==='refresh-lease/pve.json'&&++leaseReads===3)t.mock.timers.setTime(now+120001);
    return read(key);
  };
  t.mock.method(globalThis,'fetch',async url=>Response.json(parts[priceEndpoint(url)[1]]));
  const result=await refreshMarket(store,'pve');assert.equal(result.status,'failed');
  assert.equal((await store.read('snapshot/pve.json')).fetchedAt,old.fetchedAt);
  assert.ok(!writes.some(key=>key.startsWith('source/')||key==='snapshot/pve.json'));
  assert.ok(logs.some(row=>row.event==='round_failed'&&row.errorType==='lease_lost'));
});

test('publication after the refresh lease expires cannot commit a new dashboard',async t=>{
  priceClock(t);const {store,parts,writes}=priceFixture();
  store.entries.set('publication-lease/pve.json',{token:'another-publisher',expiresAt:now+300000});
  t.mock.method(globalThis,'fetch',async url=>Response.json(parts[priceEndpoint(url)[1]]));
  const work=refreshMarket(store,'pve');await priceUntil(()=>writes.includes('snapshot/pve.json'),'network and snapshot must finish before publication');
  await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(120001);
  assert.equal((await work).status,'failed');assert.equal((await store.read('dashboard/pve.json')).revision,'previous');
  assert.ok(!writes.includes('dashboard/pve.json'));assert.ok(!writes.includes('market-status/pve.json'));
});

test('historical reads keep their existing single 15 second timeout without price retries',async t=>{
  const store=memoryStore(),logs=[];let calls=0,budget=0;
  t.mock.method(console,'warn',line=>logs.push(line));
  t.mock.method(AbortSignal,'timeout',value=>{budget=value;return new AbortController().signal;});
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw new DOMException('history timeout','TimeoutError');});
  await assert.rejects(history(store,'pve','aaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.equal(calls,1);assert.equal(budget,15000);assert.equal(logs.length,0);
});
