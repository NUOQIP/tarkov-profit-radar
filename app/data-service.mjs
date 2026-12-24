import {splitDashboard,dependency} from './dashboard-transport.mjs';
import { MARKETS, MODEL_VERSION, SIGNAL_PROVENANCE_VERSION, SIGNAL_RULES, EVENT_METADATA_VERSION, CATEGORY_METADATA_VERSION, applyEventMetadata, applyCategoryMetadata, normalizeSnapshot, normalizeProfile, collectLoot, collectFlips, collectCrafts, analyzeHistory, analyzeHistorySummary, summarizeHistory, mergeRecentQuotes, quoteStatus, feeBasePrice, isShortOpportunity } from './model.mjs';
import { DASHBOARD_VERSION, compactSignals, makeDashboard } from './dashboard.mjs';
import { classifiedDashboard, readItemOverrides } from './item-overrides.mjs';
import {recordLocalQuotes,readLocalQuotes,mergeQuotePoints,QUOTE_RETENTION_DAYS} from './quote-history.mjs';
import {recordCollectionRun} from './collection-monitor.mjs';
const MINUTE=60000, DAY=86400000, PRICE_ROUND_MS=90000;
const SOURCE_NAMES=['items','items_zh','items_en','traders','hideout','barters','crafts','tasks','tasks_zh'];
const DYNAMIC_SOURCES=new Set(['items','traders','barters','crafts']);
export const DEFAULT_PRICE_INTERVAL_MS=MINUTE;
const collectionSettings=new WeakMap(),publicationQueues=new WeakMap();
export function configureCollection(store,{priceIntervalMs=DEFAULT_PRICE_INTERVAL_MS}={}) {
  const value=Number(priceIntervalMs);
  collectionSettings.set(store,{priceIntervalMs:Number.isFinite(value)?Math.min(5*MINUTE,Math.max(MINUTE,value)):DEFAULT_PRICE_INTERVAL_MS});
}
const intervalFor=store=>collectionSettings.get(store)?.priceIntervalMs||DEFAULT_PRICE_INTERVAL_MS;
const priceRetryDelay=(at,now=Date.now())=>Math.min(2**31-1,Math.max(0,(Number.isFinite(at)?at:0)-now));
// Price requests never queue behind historical downloads. Queue lengths are
// bounded as well as active work, including public detail-chart traffic.
function pool(limit,capacity){
  let active=0;const waiting=[];
  const next=()=>{while(active<limit&&waiting.length){
    const job=waiting.shift();job.signal?.removeEventListener('abort',job.cancel);
    if(job.signal?.aborted){job.reject(job.signal.reason);continue;}
    active++;Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{active--;next();});
  }};
  return (fn,{signal}={})=>new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(signal.reason);
    if(waiting.length>=capacity)return reject(Object.assign(new Error('采集队列繁忙'),{code:'COLLECTION_QUEUE_FULL'}));
    const job={fn,resolve,reject,signal,cancel:()=>{
      const index=waiting.indexOf(job);if(index<0)return;
      waiting.splice(index,1);reject(signal.reason);next();
    }};
    signal?.addEventListener('abort',job.cancel,{once:true});waiting.push(job);next();
  });
}
const priceJobs=pool(2,6),priceWaiters=pool(8,16),historyJobs=pool(1,6),priceRequests=pool(4,24),historyRequests=pool(2,24);
// These controls belong only to one price round. Historical requests retain
// their existing timeout, separate pool and item-level retry policy.
function priceFailure(errorType,endpoint,stage,attempt=0,httpStatus=null){
  return Object.assign(new Error('价格采集暂未完成'),{priceFailure:true,errorType,endpoint,stage,attempt,httpStatus});
}
function priceDiagnostic(round,error,event='request_failed'){
  console.warn(JSON.stringify({event,market:round.market,endpoint:error.endpoint??null,stage:error.stage,
    elapsedMs:Math.max(0,Date.now()-round.started),attempt:error.attempt||0,errorType:error.errorType,httpStatus:error.httpStatus??null}));
}
function priceRound(market,started){
  const round={market,started,deadline:started+PRICE_ROUND_MS,controller:new AbortController(),stage:'price_queue',failure:null,retryAt:0,sources:new Map()};
  round.timer=setTimeout(()=>round.controller.abort(priceFailure('round_deadline',null,round.stage)),Math.max(0,round.deadline-Date.now()));
  return round;
}
function checkPriceRound(round){
  if(Date.now()>=round.deadline&&!round.controller.signal.aborted)round.controller.abort(priceFailure('round_deadline',null,round.stage));
  round.controller.signal.throwIfAborted();
}
function describePriceError(error,round,endpoint,stage,attempt=0,httpStatus=null,signal){
  if(error?.priceFailure&&error!==round.controller.signal.reason)return error;
  const reason=signal?.aborted?signal.reason:round.controller.signal.aborted?round.controller.signal.reason:null;
  const code=error?.cause?.code||error?.code;
  const connection=['ECONNRESET','ECONNREFUSED','ECONNABORTED','EPIPE','ENOTFOUND','EAI_AGAIN','ETIMEDOUT',
    'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'].includes(code)||(!code&&stage==='fetch'&&error instanceof TypeError);
  const type=reason?.errorType||(error?.name==='TimeoutError'?'timeout':error instanceof SyntaxError?'parse':
    code==='COLLECTION_QUEUE_FULL'?'queue_full':connection?'connection':'internal');
  return priceFailure(type,endpoint,error instanceof SyntaxError?'parse':stage,attempt,httpStatus);
}
async function priceRetryWait(round,until){
  checkPriceRound(round);
  if(until<=Date.now())return;
  await new Promise((resolve,reject)=>{
    const signal=round.controller.signal;
    const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);resolve();};
    const cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(signal.reason);};
    const timer=setTimeout(done,until-Date.now());signal.addEventListener('abort',cancel,{once:true});
    if(signal.aborted)cancel();
  });
  checkPriceRound(round);
}
function sourceRetryAt(header,now){
  if(!header)return 0;
  const value=header.trim();
  if(/^\d+$/.test(value))return Math.min(Number.MAX_SAFE_INTEGER,now+Number(value)*1000);
  const at=/[a-z]/i.test(value)?Date.parse(value):NaN;
  return Number.isFinite(at)?Math.max(now,at):0;
}
async function priceSource(market,name,round){
  const dynamic=DYNAMIC_SOURCES.has(name),budget=name==='items'?30000:15000;
  let attempt=0,stage='request_queue',httpStatus=null;
  for(let index=0;index<(dynamic?2:1);index++){
    stage='request_queue';httpStatus=null;
    try{
      return await priceRequests(async()=>{
        checkPriceRound(round);
        const controller=new AbortController(),signal=AbortSignal.any([round.controller.signal,controller.signal]);
        let response,complete=false;
        const requestDeadline=Math.min(Date.now()+budget,round.deadline);
        const timer=setTimeout(()=>controller.abort(priceFailure('timeout',name,stage,attempt,httpStatus)),Math.max(0,requestDeadline-Date.now()));
        try{
          checkPriceRound(round);stage='fetch';attempt++;
          response=await fetch(`https://json.tarkov.dev/${market}/${name}`,{headers:{Accept:'application/json'},cache:'no-cache',signal});
          httpStatus=response.status;stage='response';
          if(!response.ok){
            const failure=priceFailure(httpStatus===429?'rate_limited':'http',name,stage,attempt,httpStatus);
            if(httpStatus===429||[500,502,503,504].includes(httpStatus))failure.retryAt=sourceRetryAt(response.headers?.get('Retry-After'),Date.now());
            throw failure;
          }
          stage='body';const value=await response.json();complete=true;checkPriceRound(round);
          if(Date.now()>=requestDeadline&&!controller.signal.aborted)controller.abort(priceFailure('timeout',name,stage,attempt,httpStatus));
          signal.throwIfAborted();
          if(dynamic&&(!value?.data||typeof value.data!=='object'))throw priceFailure('invalid_data',name,'parse',attempt,httpStatus);
          if(attempt>1)priceDiagnostic(round,priceFailure('recovered',name,stage,attempt,httpStatus),'request_recovered');
          return value;
        }catch(error){throw describePriceError(error,round,name,stage,attempt,httpStatus,signal);}
        finally{
          clearTimeout(timer);
          if(!complete){controller.abort();try{await response?.body?.cancel();}catch{}}
        }
      },{signal:round.controller.signal});
    }catch(error){
      const failure=describePriceError(error,round,name,stage,attempt,httpStatus);
      priceDiagnostic(round,failure,['batch_cancelled','round_deadline'].includes(failure.errorType)?'request_cancelled':'request_failed');
      if(failure.retryAt){
        round.retryAt=Math.max(round.retryAt,failure.retryAt);
        await round.rememberRetry(round.retryAt);
      }
      const retry=dynamic&&(failure.errorType==='timeout'||failure.errorType==='connection'||failure.httpStatus===429||[500,502,503,504].includes(failure.httpStatus));
      const until=Math.max(Date.now()+1000,failure.retryAt||0);
      if(!retry||index===1||round.controller.signal.aborted||until>=round.deadline)throw failure;
      stage='retry_wait';
      try{await priceRetryWait(round,until);}catch(error){
        const cancelled=describePriceError(error,round,name,stage,attempt,httpStatus);
        priceDiagnostic(round,cancelled,'request_cancelled');throw cancelled;
      }
    }
  }
}
async function serializePublication(store,market,fn){
  let queues=publicationQueues.get(store);if(!queues){queues=new Map();publicationQueues.set(store,queues);}
  const prior=queues.get(market)||Promise.resolve(),work=prior.catch(()=>{}).then(async()=>{
    const key=`publication-lease/${market}.json`,token=crypto.randomUUID(),deadline=Date.now()+MINUTE;let generation=null;
    do{
      await updateStored(store,key,old=>{
        generation=null;
        if(old?.expiresAt>Date.now())return null;
        generation=Math.max(old?.generation||0,Date.now())+1;return {token,generation,expiresAt:Date.now()+MINUTE};
      });
      if(generation===null)await new Promise(resolve=>setTimeout(resolve,250));
    }while(generation===null&&Date.now()<deadline);
    if(generation===null)throw new Error('发布正在进行，请稍后重试');
    const assertOwner=async()=>{const lease=await store.read(key);if(lease?.token!==token||lease.expiresAt<=Date.now())throw new Error('发布租约已失效');};
    try{return await fn(generation,assertOwner);}
    finally{await updateStored(store,key,old=>old?.token===token?{...old,token:null,expiresAt:0}:null);}
  });queues.set(market,work);
  try{return await work;}finally{if(queues.get(market)===work)queues.delete(market);}
}
function boundedCache(limit){return new class extends Map{
  get(key){const value=super.get(key);if(super.has(key)){super.delete(key);super.set(key,value);}return value;}
  set(key,value){super.delete(key);super.set(key,value);while(this.size>limit)this.delete(this.keys().next().value);return this;}
}();}
// Detail-chart traffic must not evict the three large market bundles.
const cache=boundedCache(16),historyCache=boundedCache(64),historyRetryAt=boundedCache(128),inflight=new WeakMap(),encodedDashboards=new WeakMap();
const keyFor=(store,key)=>`${store.namespace}:${key}`;
async function once(store,key,fn) {
  // R2 stores are created per request. Do not share an in-flight I/O promise across
  // Worker requests: a disconnected caller can otherwise strand later callers.
  let pending=inflight.get(store);
  if(!pending){pending=new Map();inflight.set(store,pending);}
  if(pending.has(key))return pending.get(key);
  const work=fn().finally(()=>pending.delete(key));pending.set(key,work);return work;
}
async function upstream(path,historical=false) {
  return (historical?historyRequests:priceRequests)(async()=>{
    const response=await fetch(`https://json.tarkov.dev/${path}`,{headers:{Accept:'application/json'},cache:'no-cache',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error(`上游暂不可用（${response.status}）`);
    return await response.json();
  });
}
export function r2Store(bucket) {
  if(!bucket)throw new Error('行情存储尚未连接');
  return {
    namespace:'hosted',
    async read(key){const obj=await bucket.get(key);return obj?obj.json():null;},
    async write(key,value){await bucket.put(key,JSON.stringify(value),{httpMetadata:{contentType:'application/json'}});},
    async delete(key){await bucket.delete(key);},
    async update(key,change){
      for(let attempt=0;attempt<4;attempt++){
        const object=await bucket.get(key),prior=object?await object.json():null;
        const next=change(prior);if(next===null)return;
        const onlyIf=object?{etagMatches:object.etag}:new Headers({'If-None-Match':'*'});
        const written=await bucket.put(key,JSON.stringify(next),{onlyIf,httpMetadata:{contentType:'application/json'}});
        if(written)return;
      }
      throw new Error('并发留档未完成，等待下次采集');
    }
  };
}
async function cachedSource(store,market,name,maxAge,{force=false,round}={}) {
  const key=`source/${market}/${name}.json`;
  checkPriceRound(round);
  const old=await store.read(key);
  checkPriceRound(round);
  if(!force&&old&&Date.now()-old.at<maxAge)return old.value;
  try{
    const value=await priceSource(market,name,round),entry={at:Date.now(),value};
    checkPriceRound(round);round.sources.set(key,entry);return value;
  }catch(error){if(!round.controller.signal.aborted&&maxAge>5*MINUTE&&old&&Date.now()-old.at<7*DAY)return old.value;throw error;}
}
async function assertPriceLease(store,market,token){
  const lease=await store.read(`refresh-lease/${market}.json`);
  if(lease?.token!==token||lease.expiresAt<=Date.now())throw priceFailure('lease_lost',null,'lease');
  return lease;
}
export async function snapshot(store,market,{force=false,leaseToken,round}={}) {
  const key=`snapshot/${market}.json`,memoryKey=keyFor(store,key);
  // All refreshes, including future digest callers, use the same market lease.
  // Do this before the raw-source single flight to avoid waiting on ourselves.
  if(!leaseToken){
    const prior=applyCategoryMetadata(applyEventMetadata(cache.get(memoryKey)||await store.read(key)));
    if(!force&&prior?.version===2&&prior.market===market&&prior.modelVersion===MODEL_VERSION&&Date.now()-Date.parse(prior.fetchedAt)<intervalFor(store))return prior;
    const result=await refreshMarket(store,market);
    if(!result.dashboard)throw new Error('行情服务暂不可用');
    return result.warning?{...result.dashboard.snapshot,warning:result.warning}:result.dashboard.snapshot;
  }
  return once(store,memoryKey,async()=>{
    const prior=applyCategoryMetadata(applyEventMetadata(cache.get(memoryKey)||await store.read(key)));
    if(!force&&prior?.version===2&&prior.modelVersion===MODEL_VERSION&&prior.profileMetadataVersion===2&&prior.imageVersion===1&&prior.categoryMetadataVersion===CATEGORY_METADATA_VERSION&&Date.now()-Date.parse(prior.fetchedAt)<intervalFor(store))return prior;
      const parts={};round.stage='source_batch';
      for(let index=0;index<SOURCE_NAMES.length;index+=6){
        const results=await Promise.allSettled(SOURCE_NAMES.slice(index,index+6).map(async name=>{
          try{
            const dynamic=DYNAMIC_SOURCES.has(name),age=dynamic?intervalFor(store):12*60*MINUTE;
            parts[name]=await cachedSource(store,market,name,age,{force:dynamic&&force,round});
          }catch(error){
            const failure=describePriceError(error,round,name,'cache_read');
            round.failure??=failure;
            if(!round.controller.signal.aborted)round.controller.abort(priceFailure('batch_cancelled',null,'source_batch'));
            throw failure;
          }
        }));
        if(round.failure)throw round.failure;
        const rejected=results.find(result=>result.status==='rejected');if(rejected)throw rejected.reason;
        checkPriceRound(round);
      }
      // No source request or retry remains. Leave the lease's final 30 seconds
      // for normalization and publication rather than renewing the lease.
      clearTimeout(round.timer);round.stage='normalize';
      let data;
      try{data=normalizeSnapshot(parts,market);}catch{throw priceFailure('invalid_data',null,'normalize');}
      const taskMap=parts.tasks?.data?.tasks||{},zh=parts.tasks_zh?.data||{};
      data.tasks=Object.fromEntries(Object.values(taskMap).map(t=>[t.id,{id:t.id,name:zh[t.name]||t.normalizedName,level:t.minPlayerLevel}]));
      delete data.taskNames;
      if(leaseToken){
        round.stage='source_commit';
        for(const [sourceKey,entry] of round.sources){await assertPriceLease(store,market,leaseToken);await store.write(sourceKey,entry);}
        round.stage='snapshot_commit';const lease=await assertPriceLease(store,market,leaseToken);
        data._sourceGeneration=lease.generation;
        await updateStored(store,key,old=>{
          if(lease.expiresAt<=Date.now())throw priceFailure('lease_lost',null,'snapshot_commit');
          if((old?._sourceGeneration||0)>data._sourceGeneration)throw new Error('已有更新的价格采集');
          return data;
        });
      }
      cache.set(memoryKey,data);
      return data;
  });
}
function versionOf(row,data){
  return JSON.stringify([MODEL_VERSION,data.flea.sellOfferFeeRate,data.flea.sellRequirementFeeRate,feeBasePrice(row.item,data),row.count,row.seconds||0,
    row.recipe?.map(m=>[m.item.id,m.count,m.tool]) || [],row.level,row.task||null,row.editions||[]]);
}
export async function recordDay(store,data,now=Date.now()) {
  const date=new Date(now).toISOString().slice(0,10),hour=Math.floor(now/3600000),key=`ledger/${data.market}/${date}.json`;
  const profile={...normalizeProfile(),includeLosses:true,includeEvents:true};
  const all=[...collectFlips(data,profile,now),...collectCrafts(data,profile,now)];
  const change=oldDay=>{
  const prior=oldDay||{date,market:data.market,modelVersion:MODEL_VERSION,hours:[],rows:{}};
  if(prior.hours.includes(hour))return null;
  // Keep only paired fresh sale and material observations; no stale-output profits.
  for(const row of all){
    if(quoteStatus(row.item,data,{},now)!=='可参考'&&row.channel==='跳蚤')continue;
    const version=versionOf(row,data),old=prior.rows[row.id];
    const value=row.profit;
    const entry=old?.version===version?old:{version,count:0,sum:0,min:Infinity,max:-Infinity,positive:0,kind:row.kind};
    entry.count++;entry.sum+=value;entry.min=Math.min(entry.min,value);entry.max=Math.max(entry.max,value);
    if(value>0)entry.positive++;
    prior.rows[row.id]=entry;
  }
  prior.hours.push(hour);prior.updatedAt=new Date(now).toISOString();
  return prior;
  };
  if(store.update)await store.update(key,change);
  else await once(store,keyFor(store,`write/${key}`),async()=>{const next=change(await store.read(key));if(next)await store.write(key,next);});
  cache.delete(keyFor(store,`ledger-index/${data.market}`));
}
export async function profitHistory(store,market,now=Date.now()) {
  const key=keyFor(store,`ledger-index/${market}`),old=cache.get(key);
  if(old&&now-old.at<60*MINUTE)return old.value;
  const days=[];
  for(let index=0;index<=30;index++){
    const date=new Date(now-index*DAY).toISOString().slice(0,10);
    days.push(`ledger/${market}/${date}.json`);
  }
  const records=[];
  for(let index=0;index<days.length;index+=5){
    const values=await Promise.all(days.slice(index,index+5).map(k=>store.read(k)));
    records.push(...values.filter(Boolean));
  }
  const value={market,days:records.length,records};
  cache.set(key,{at:now,value});return value;
}
export async function history(store,market,id,{waitUntil,includeLocal=true}={}) {
  const key=`history/${market}/${id}.json`,memoryKey=keyFor(store,key);
  return once(store,memoryKey+(includeLocal?'/local':'/upstream'),async()=>{
  const local=includeLocal?await readLocalQuotes(store,market,id):[];
  const combine=result=>{
    const cutoff=Date.now()-QUOTE_RETENTION_DAYS*DAY;
    const points=mergeQuotePoints((result?.points||[]).filter(p=>p.timestamp>=cutoff),local);
    return {...result,market,id,at:result?.at??null,points,lastQuoteAt:points.at(-1)?.timestamp??null};
  };
  const download=old=>once(store,'refresh/'+memoryKey,async()=>{
    try{
      const raw=await upstream(`${market}/prices/${id}`,true);
      if(!Array.isArray(raw.data))throw new Error('历史数据格式异常');
      const cutoff=Date.now()-QUOTE_RETENTION_DAYS*DAY;
      const points=raw.data.filter(p=>Number.isFinite(p.timestamp)&&p.timestamp>=cutoff&&p.timestamp<=Date.now()+MINUTE);
      if(!points.some(p=>Number.isFinite(p.priceMin)&&p.priceMin>0))throw new Error('历史数据为空');
      const result={market,id,at:Date.now(),points:mergeQuotePoints((old?.points||[]).filter(p=>p.timestamp>=cutoff),points)};
      await store.write(key,result);historyCache.set(memoryKey,result);historyRetryAt.delete(memoryKey);return result;
    }catch(error){
      historyRetryAt.set(memoryKey,Date.now()+MINUTE);
      if(old)return {...old,warning:'历史数据暂未更新'};throw error;
    }
  });
  const refresh=async old=>{
    try{return combine(await download(old));}
    catch(error){if(local.length)return {...combine(old),warning:'历史数据暂未更新'};throw error;}
  };
    const saved=historyCache.get(memoryKey)||await store.read(key);
    const old=saved&&(!saved.market||saved.market===market)&&(!saved.id||saved.id===id)?saved:null;
    if(old)historyCache.set(memoryKey,old);
    if(old&&Date.now()-old.at<30*MINUTE)return combine(old);
    if((historyRetryAt.get(memoryKey)||0)>Date.now()){
      if(old||local.length)return {...combine(old),warning:'历史数据暂未更新'};
      throw new Error('历史数据暂未更新');
    }
    if((old||local.length)&&waitUntil){waitUntil(refresh(old).catch(()=>{}));return {...combine(old),warning:'历史数据更新中'};}
    return refresh(old);
  });
}
export async function scanSignals(store,data,limit=24) {
  const key=`signals/${data.market}.json`,memoryKey=keyFor(store,key);
  return once(store,'scan/'+memoryKey,async()=>{
    const [stored,scanState]=await Promise.all([store.read(key),store.read(`signal-scan/${data.market}.json`)]);
    const now=Date.now(),book=compactSignals(stored,data,now),attempts=scanState?.attempts||{},migrationMisses=scanState?.migrationMisses||{},patches={};
    const requestedLimit=Number(limit);limit=Number.isFinite(requestedLimit)?Math.max(0,Math.min(24,Math.floor(requestedLimit))):24;
    const candidates=collectLoot(data,{includeEvents:true},now).filter(r=>['可参考','报价延迟'].includes(r.status)&&(r.slotValue>=20000||r.item.change48>=10));
    const needsMigration=entry=>Number.isFinite(entry?.at)&&(entry.summary?.historyVersion!==5||entry.summary?.provenanceVersion!==SIGNAL_PROVENANCE_VERSION);
    const downloadIds=new Set(candidates.map(r=>r.item.id));
    // Existing summaries below the discovery floor may still have real cached
    // history. Replay it locally without widening the network candidate set.
    const cacheOnly=Object.entries(book.entries).filter(([id,entry])=>!downloadIds.has(id)&&data.items[id]&&needsMigration(entry))
      .map(([id])=>({r:{item:data.items[id]},canDownload:false}));
    const eligible=[...candidates.map(r=>({r,canDownload:true})),...cacheOnly].map(({r,canDownload})=>{
      const entry=book.entries[r.item.id],s=entry?.summary?analyzeHistorySummary(entry.summary,r.item,data,{includeEvents:true,intelligence:3},now):null;
      const scan=Date.parse(r.item.scan),fresh=Number.isFinite(scan)&&scan<=now+MINUTE&&now-scan<=SIGNAL_RULES.quoteMaxAge&&r.item.offers>=SIGNAL_RULES.minOffers;
      const rising=Boolean(s?.watch||s?.short||s?.change7>=.15||s?.change24>=.2||r.item.change48>=10),hot=fresh&&rising;
      const attempt=attempts[r.item.id],delay=hot?30*MINUTE:60*MINUTE;
      const backoff=attempt?.failures?Math.min(6*60,60*2**Math.min(attempt.failures-1,3))*MINUTE:delay;
      const refreshReady=canDownload&&(!attempt||now-attempt.at>=backoff)&&(!Number.isFinite(entry?.at)||now-entry.at>=delay);
      const migrate=needsMigration(entry)&&now-(migrationMisses[r.item.id]||0)>=60*MINUTE;
      return {r,s,fresh,rising,refreshReady,migrate};
    }).filter(candidate=>candidate.migrate||candidate.refreshReady);
    const rising=eligible.filter(candidate=>candidate.rising).sort((a,b)=>Number(b.fresh)-Number(a.fresh)||
      (b.s?.riseChange??b.s?.change7??b.r.item.change48/100)-(a.s?.riseChange??a.s?.change7??a.r.item.change48/100)||a.r.item.id.localeCompare(b.r.item.id));
    const lastHistory=candidate=>book.entries[candidate.r.item.id]?.at??attempts[candidate.r.item.id]?.at??0;
    const oldest=(a,b)=>lastHistory(a)-lastHistory(b)||a.r.item.id.localeCompare(b.r.item.id);
    // Every due known item participates: there is no 1–12 hour dead zone.
    const known=eligible.filter(candidate=>Number.isFinite(book.entries[candidate.r.item.id]?.at)).sort(oldest);
    const unseen=eligible.filter(candidate=>!Number.isFinite(book.entries[candidate.r.item.id]?.at)).sort(oldest);
    const fair=[];for(let n=0;n<Math.max(known.length,unseen.length);n++){if(known[n])fair.push(known[n]);if(unseen[n])fair.push(unseen[n]);}
    const selected=[],selectedIds=new Set(),add=candidate=>{
      if(selected.length<limit&&!selectedIds.has(candidate.r.item.id)){selected.push(candidate);selectedIds.add(candidate.r.item.id);return true;}return false;
    };
    const priorityCapacity=limit-Math.ceil(limit/3);
    for(const candidate of rising){if(selected.length>=priorityCapacity)break;add(candidate);}
    for(const candidate of fair)add(candidate);
    for(const candidate of rising)add(candidate);
    const acceptHistory=(result,r)=>{
      const readAt=Date.now(),points=(result.points||[]).filter(p=>Number.isFinite(p.timestamp)&&p.timestamp>=readAt-QUOTE_RETENTION_DAYS*DAY&&p.timestamp<=readAt+MINUTE);
      if(!points.length)return false;
      const previous=book.entries[r.item.id],usable=points.some(p=>Number.isFinite(p.priceMin)&&p.priceMin>0&&Number.isFinite(p.offerCount)&&p.offerCount>=3);
      if(!usable&&!points.some(p=>p.timestamp>=readAt-SIGNAL_RULES.historyObservationWindow&&!Object.hasOwn(p,'offerCountMin')&&!Object.hasOwn(p,'offerCountAvg')))return false;
      const at=usable?(Number.isFinite(result.at)?result.at:null):(previous?.at??null),summary=summarizeHistory(points,r.item,readAt,at);
      // Sparse/invalid responses must not erase already observed day medians.
      // Their recent bad observations still enter replay and interrupt a chain.
      summary.daily=[...new Map([...(previous?.summary.daily||[]),...summary.daily])].sort(([a],[b])=>a-b);
      summary.recent=mergeRecentQuotes([...(previous?.summary.recent||[]),...summary.recent],r.item,readAt);
      patches[r.item.id]={at,summary};book.entries[r.item.id]=patches[r.item.id];delete migrationMisses[r.item.id];
      return usable;
    };
    for(let index=0;index<selected.length;index+=2){
      await Promise.all(selected.slice(index,index+2).map(async candidate=>{
        const {r,migrate,refreshReady}=candidate;
        const previous=attempts[r.item.id];let failed=true;
        try{
          if(migrate){
            migrationMisses[r.item.id]=Date.now();
            const cached=await store.read(`history/${data.market}/${r.item.id}.json`);
            if(cached?.market===data.market&&cached.id===r.item.id&&Array.isArray(cached.points)&&cached.points.length){
              // Reinterpret real cached rows before making more requests. Their
              // original fetch time and timestamps are retained, not refreshed.
              acceptHistory(cached,r);if(patches[r.item.id])return;
            }
          }
          if(!refreshReady)return;
          // Publication already folds local daily/recent observations into the book.
          const result=await history(store,data.market,r.item.id,{includeLocal:false});
          const usable=Array.isArray(result.points)&&result.points.length?acceptHistory(result,r):false;
          failed=Boolean(result.warning)||!usable;
        }catch{ /* Missing evidence is never replaced with an invented trend. */ }
        attempts[r.item.id]={at:Date.now(),failures:failed?(previous?.failures||0)+1:0};
      }));
    }
    await store.write(`signal-scan/${data.market}.json`,{attempts:Object.fromEntries(Object.entries(attempts).filter(([id,a])=>data.items[id]&&now-a.at<7*DAY)),
      migrationMisses:Object.fromEntries(Object.entries(migrationMisses).filter(([id,at])=>data.items[id]&&now-at<7*DAY))});
    // Return only newly read histories. Publishing merges them into the latest
    // live book; a slow scan must not overwrite subsequent price observations.
    return {entries:patches,checkedAt:new Date().toISOString(),total:candidates.length};
  });
}
export async function digest(store,market,origin) {
  const data=await snapshot(store,market),book=await store.read(`signals/${market}.json`),profile=normalizeProfile(),rows=[...collectFlips(data,profile),...collectCrafts(data,profile)].sort((a,b)=>b.profit-a.profit);
  const items=rows.slice(0,10).map(r=>{
    const h=book?.entries[r.item.valuationId||r.item.id],s=h?.summary?analyzeHistorySummary(h.summary,r.item,data,profile):h?.points?analyzeHistory(h.points,r.item,data,profile):null;
    return {id:r.id,itemId:r.item.id,name:r.item.name,type:r.kind,profit:Math.round(r.profit),hourly:r.hourly?Math.round(r.hourly):null,
      basis:r.kind==='craft'&&r.fuel===null?'before-fuel':'after-fee',cost:Math.round(r.purchase),market,short:isShortOpportunity(r,s),
      quoteAt:r.item.scan,conditions:{trader:r.trader?.name,level:r.level,task:r.task||null,station:r.station?.name},
      url:`${origin}/?market=${market}&item=${r.item.id}`};
  });
  return {version:1,market,generatedAt:data.fetchedAt,source:data.source,delivery:'read-only; no QQ messages sent',items,
    text:[`塔科夫赚钱监控 · ${MARKETS[market]}`,...items.slice(0,5).map(i=>`${i.name} · 预计${i.basis==='before-fuel'?'扣燃料前':''}收益 ₽${i.profit.toLocaleString('zh-CN')}`),`${origin}/?market=${market}`].join('\n')};
}
const validDashboard=value=>value?.version===DASHBOARD_VERSION&&value.modelVersion===MODEL_VERSION&&value.snapshot?.eventMetadataVersion===EVENT_METADATA_VERSION&&value.snapshot?.categoryMetadataVersion===CATEGORY_METADATA_VERSION;
async function updateStored(store,key,change){
  if(store.update)return store.update(key,change);
  return once(store,'write/'+key,async()=>{const next=change(await store.read(key));if(next!==null)await store.write(key,next);});
}
async function fingerprint(value){
  const bytes=new TextEncoder().encode(JSON.stringify(value)),hash=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('').slice(0,32);
}
async function readPublished(store,market){
  const memoryKey=keyFor(store,`dashboard/${market}`),meta=await store.read(`market-status/${market}.json`);
  let ready=cache.get(memoryKey);
  if(!ready||!meta||ready.revision!==meta.revision)ready=await store.read(`dashboard/${market}.json`);
  if(ready?.version!==DASHBOARD_VERSION||ready.market!==market||ready.snapshot?.market!==market)return null;
  cache.set(memoryKey,ready);return ready;
}
function mergeSignalBook(prior,patch,data,now,localDaily={}){
  const entries={...(prior?.entries||{})};
  for(const [id,incoming] of Object.entries(patch?.entries||{})){
    if(!data.items[id])continue;
    const old=entries[id],basis=!old||(Number.isFinite(incoming.at)?incoming.at:-Infinity)>=(Number.isFinite(old.at)?old.at:-Infinity)?incoming:old;
    const summary=basis.summary;
    if(!summary)continue;
    entries[id]={at:basis.at,summary:{...summary,historyVersion:Math.max(incoming.summary?.historyVersion||0,old?.summary?.historyVersion||0),
      provenanceVersion:Math.max(incoming.summary?.provenanceVersion||0,old?.summary?.provenanceVersion||0),
      recent:mergeRecentQuotes([...(incoming.summary?.recent||[]),...(old?.summary?.recent||[])],data.items[id],now)}};
  }
  for(const [id,daily] of Object.entries(localDaily)){
    if(!data.items[id])continue;
    const old=entries[id]||{at:null,summary:{daily:[],recent:[]}};
    entries[id]={...old,summary:{...old.summary,daily:[...new Map([...daily,...(old.summary?.daily||[])])].sort(([a],[b])=>a-b)}};
  }
  return compactSignals({entries,checkedAt:patch?.checkedAt||prior?.checkedAt||null,total:patch?.total??prior?.total??0},data,now);
}
async function publishMarket(store,market,{patch,ledger,priceToken}={}){
  if(priceToken)await assertPriceLease(store,market,priceToken);
  return serializePublication(store,market,async(generation,assertOwner)=>{
    let priceLease;
    const assertPublication=async()=>{await assertOwner();if(priceToken)priceLease=await assertPriceLease(store,market,priceToken);};
    const assertCommit=()=>{if(priceLease&&priceLease.expiresAt<=Date.now())throw priceFailure('lease_lost',null,'publication');};
    await assertPublication();
    // Always re-read after the network work, inside the publication queue.
    // Histories belong to items; they never bring their captured old snapshot.
    let data=await store.read(`snapshot/${market}.json`);
    if(data?.version!==2||data.market!==market)throw new Error('尚无行情快照');
    data=applyCategoryMetadata(applyEventMetadata(data));
    const {warning,collectionWarning,_sourceGeneration,...cleanData}=data,now=Date.now(),prior=await readPublished(store,market);
    const localDaily=await recordLocalQuotes(store,data,now,{assertOwner:assertPublication,seed:prior?.signals,previous:prior?.snapshot});
    let book;
    await assertPublication();
    await updateStored(store,`signals/${market}.json`,old=>{
      assertCommit();
      book=null;
      if((old?._publicationGeneration||0)>generation)return null;
      book=mergeSignalBook(old,patch,cleanData,now,localDaily);return {...book,_publicationGeneration:generation};
    });
    if(!book)throw new Error('已有更新的历史发布');
    const candidate=makeDashboard(cleanData,book,{records:ledger??prior?.ledger??[]},now);
    // Fetch/check timestamps are operational state, not new prices. Keep the
    // exact previously published bundle when its financial contents are equal.
    const {fetchedAt,...priceContent}=candidate.snapshot;
    const priceRevision=await fingerprint({market,flea:priceContent.flea,items:Object.values(priceContent.items).map(i=>
      [i.id,i.price,i.scan,i.offers,i.average,i.basePrice,i.buy,i.sell])});
    const revision=await fingerprint({modelVersion:MODEL_VERSION,snapshot:priceContent,signals:candidate.signals,ledger:candidate.ledger});
    const ready=validDashboard(prior)&&prior.revision===revision?prior:{...candidate,revision,priceRevision,
      publishedAt:candidate.preparedAt,sourceFetchedAt:cleanData.fetchedAt};
    await assertPublication();
    let saved=false;
    await updateStored(store,`dashboard/${market}.json`,old=>{
      assertCommit();
      saved=false;if((old?._publicationGeneration||0)>generation)return null;saved=true;return {...ready,_publicationGeneration:generation};
    });
    if(!saved)throw new Error('已有更新的行情发布');
    await assertPublication();
    await updateStored(store,`market-status/${market}.json`,old=>{
      assertCommit();return (old?._publicationGeneration||0)>generation?null:
        {market,revision:ready.revision,priceRevision:ready.priceRevision,publishedAt:ready.publishedAt,
          sourceFetchedAt:cleanData.fetchedAt,_publicationGeneration:generation};
    });
    cache.set(keyFor(store,`dashboard/${market}`),ready);return ready;
  });
}
const exposedDashboards=new WeakMap();
async function publicDashboard(store,ready){
  if(!ready)return null;
  const classified=await classifiedDashboard(store,ready),cached=exposedDashboards.get(classified);
  if(cached)return cached;
  const {_publicationGeneration,...visible}=classified;
  const value={...visible,revision:`${ready.revision}-c${classified.snapshot.classificationRevision||0}`};
  exposedDashboards.set(classified,value);return value;
}
export async function marketStatus(store,market){
  const [meta,lease,config]=await Promise.all([store.read(`market-status/${market}.json`),store.read(`refresh-lease/${market}.json`),readItemOverrides(store)]);
  const now=Date.now();
  return {market,revision:meta?.revision?`${meta.revision}-c${config.revision}`:null,priceRevision:meta?.priceRevision||null,
    publishedAt:meta?.publishedAt||null,sourceFetchedAt:meta?.sourceFetchedAt||null,
    refreshing:Boolean(inflight.get(store)?.has(`price/${market}`)||(lease?.version===2&&lease.expiresAt>now)),
    retryAfterMs:priceRetryDelay(lease?.version===2?lease.nextAllowedAt:0,now),warning:lease?.version===2?lease.warning||null:null};
}
async function finishPriceLease(store,market,token,failed,retryAt=0){
  await updateStored(store,`refresh-lease/${market}.json`,old=>{
    if(old?.token!==token)return null;
    const failures=failed?Math.min(8,(old.failures||0)+1):0;
    const delay=failed?Math.min(15*MINUTE,intervalFor(store)*2**(failures-1)):intervalFor(store);
    const upstreamRetryAt=Math.max(old.upstreamRetryAt||0,retryAt);
    return {...old,completedToken:token,completedAt:Date.now(),token:null,expiresAt:0,
      nextAllowedAt:Math.max(Date.now()+delay,upstreamRetryAt),upstreamRetryAt,failures,
      warning:failed?'价格更新失败，保留最近成功快照，稍后重试':null};
  });
}
export async function refreshMarket(store,market){
  if(!Object.hasOwn(MARKETS,market))throw new Error('未知市场');
  const callStarted=Date.now();
  return once(store,`price/${market}`,async()=>{
    const key=`refresh-lease/${market}.json`,token=crypto.randomUUID(),started=Date.now();let acquired=false,lease;
    await updateStored(store,key,old=>{
      acquired=false;lease=old?.version===2?old:null;
      if(lease&&(lease.expiresAt>started||Math.max(lease.nextAllowedAt||0,lease.upstreamRetryAt||0)>started))return null;
      acquired=true;lease={version:2,token,generation:Math.max(lease?.generation||0,started)+1,
        expiresAt:started+2*MINUTE,nextAllowedAt:started+intervalFor(store),upstreamRetryAt:lease?.upstreamRetryAt||0,failures:lease?.failures||0,warning:lease?.warning||null};
      return lease;
    });
    let ready=await readPublished(store,market),status='cooldown',warning=null;
    if(!acquired){
      // Another hosted isolate may own this refresh. Await that publication,
      // with a fixed deadline; same-process callers already share this promise.
      const before=ready?.revision,joinedToken=lease?.token,deadline=Math.min(started+2*MINUTE,lease?.expiresAt||started);
      if(deadline>started)await priceWaiters(async()=>{
        while(lease?.expiresAt>Date.now()&&Date.now()<deadline){
          await new Promise(resolve=>setTimeout(resolve,500));lease=await store.read(key);
        }
      });
      ready=await readPublished(store,market);
      if(deadline>started){
        const completed=lease?.completedToken===joinedToken&&lease.token===null;
        status=!completed||lease.warning?'failed':ready?.revision!==before?'updated':'unchanged';
        if(!completed)warning='价格更新等待超时，保留最近成功快照，稍后重试';
      }
    }else{
      const before=ready?.revision,round=priceRound(market,started);let failed=false,runFailure=null;
      round.rememberRetry=async retryAt=>updateStored(store,key,old=>old?.token===token?
        {...old,upstreamRetryAt:Math.max(old.upstreamRetryAt||0,retryAt),nextAllowedAt:Math.max(old.nextAllowedAt||0,retryAt)}:null);
      try{
        // Only the lease owner consumes a price slot. Joining an existing
        // market refresh never prevents other markets from fetching prices.
        await priceJobs(async()=>{
          checkPriceRound(round);await assertPriceLease(store,market,token);
          await snapshot(store,market,{force:true,leaseToken:token,round});
          round.stage='publication';
          ready=await publishMarket(store,market,{priceToken:token});status=ready.revision===before?'unchanged':'updated';
        },{signal:round.controller.signal});
      }catch(error){
        failed=true;status='failed';
        const failure=round.failure||describePriceError(error,round,null,round.stage);runFailure=failure;
        priceDiagnostic(round,failure,'round_failed');
        // Re-evaluate expiry using the last real snapshot. Do not advance its
        // fetchedAt, and do not present failed collection as a successful one.
        try{ready=await publishMarket(store,market,{priceToken:token});}catch{ready=await readPublished(store,market);}
      }finally{
        clearTimeout(round.timer);
        try{await finishPriceLease(store,market,token,failed,round.retryAt);}
        catch(error){status='failed';runFailure=priceFailure('storage',null,'coordination');throw error;}
        finally{
          let sourceFetchedAt=null;
          try{sourceFetchedAt=(await store.read(`market-status/${market}.json`))?.sourceFetchedAt||null;}catch{}
          await recordCollectionRun(store,market,{startedAt:started,completedAt:Date.now(),status,sourceFetchedAt,failure:runFailure});
        }
      }
      lease=await store.read(key);
    }
    const meta=await store.read(`market-status/${market}.json`);
    return {market,status,dashboard:ready,sourceFetchedAt:meta?.sourceFetchedAt||ready?.snapshot.fetchedAt||null,
      retryAfterMs:priceRetryDelay(lease?.nextAllowedAt),
      warning:warning||(status==='failed'?'价格更新失败，保留最近成功快照，稍后重试':lease?.warning||null)};
  }).catch(async error=>{
    priceDiagnostic({market,started:callStarted},error?.priceFailure?error:priceFailure('storage',null,'coordination'),'round_failed');
    return {market,status:'failed',dashboard:await readPublished(store,market).catch(()=>null),
      retryAfterMs:intervalFor(store),warning:'价格更新暂未完成，请稍后重试'};
  });
}
// Keep the existing import for callers that only need the price bundle.
export async function collectMarket(store,market){
  const result=await refreshMarket(store,market);
  if(!result.dashboard)throw new Error('行情服务暂不可用');
  return result.dashboard;
}
export async function collectMarketHistory(store,market,limit=24){
  return once(store,`history-job/${market}`,()=>historyJobs(async()=>{
    const data=await store.read(`snapshot/${market}.json`);if(!data?.items)return null;
    const key=`history-lease/${market}.json`,now=Date.now(),token=crypto.randomUUID();let acquired=false;
    await updateStored(store,key,old=>{acquired=false;if(old&&old.nextAllowedAt>now)return null;acquired=true;return {token,nextAllowedAt:now+5*MINUTE};});
    if(!acquired)return null;
    // Ledger recording and full-history reads are deliberately outside prices.
    await recordDay(store,data);
    const patch=await scanSignals(store,data,limit),ledger=await profitHistory(store,market);
    return publishMarket(store,market,{patch,ledger:ledger.records});
  }));
}
export async function dashboard(store,market,waitUntil){
  let ready=await readPublished(store,market);
  if(!validDashboard(ready)){
    // Migrate the public cache in place; old history remains real evidence,
    // but is reinterpreted by MODEL_VERSION and the stricter current gates.
    try{ready=await publishMarket(store,market);}catch{ready=(await refreshMarket(store,market)).dashboard;}
  }
  if(!ready)throw new Error('行情服务暂不可用');
  if(waitUntil){
    waitUntil(refreshMarket(store,market).catch(()=>{}));
    waitUntil(collectMarketHistory(store,market).catch(()=>{}));
  }
  return ready;
}
export async function handleApi(request,store,context={}) {
  const url=new URL(request.url),market=url.searchParams.get('market')||'pve';
  const json=(value,status=200,headers={})=>{
    const isDashboard=Boolean(value?.snapshot&&value.version===DASHBOARD_VERSION);
    let body=isDashboard?encodedDashboards.get(value):null;
    if(!body){body=JSON.stringify(value);if(isDashboard)encodedDashboards.set(value,body);}
    const responseHeaders={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers};
    // The Node transport can reuse one encoded public buffer across concurrent readers.
    return context.jsonResponse?context.jsonResponse(body,status,responseHeaders):new Response(body,{status,headers:responseHeaders});
  };
  if(request.method!=='GET')return json({error:'只支持读取'},405);
  if(!Object.hasOwn(MARKETS,market))return json({error:'未知市场'},400);
  try{
    if(url.pathname==='/api/dashboard'){
      const full=await publicDashboard(store,await dashboard(store,market,context.waitUntil)),ready=url.searchParams.get('transport')==='split'?splitDashboard(store,full):full,etag=`W/"dashboard-${market}-${ready.revision}-${DASHBOARD_VERSION}${ready.transportVersion?'-split1-'+ready.catalogRevision+'-'+ready.ledgerRevision:''}"`;
      const headers={'ETag':etag,'Cache-Control':'public, max-age=0, must-revalidate'};
      if((request.headers.get('If-None-Match')||'').split(',').some(value=>value.trim()==='*'||value.trim().replace(/^W\//,'')===etag.replace(/^W\//,'')))return new Response(null,{status:304,headers});
      return json(ready,200,headers);
    }
    if(url.pathname==='/api/catalog'||(url.pathname==='/api/ledger'&&url.searchParams.get('transport')==='split')){
      const kind=url.pathname==='/api/catalog'?'catalog':'ledger',requested=url.searchParams.get('revision');
      let value=requested?dependency(store,kind,market,requested):null;
      if(!value){
        const full=await publicDashboard(store,await dashboard(store,market));
        const core=splitDashboard(store,full),current=kind==='catalog'?core.catalogRevision:core.ledgerRevision;
        value=dependency(store,kind,market,requested||current);
      }
      if(!value)return json({error:'行情版本已更新',code:'TRANSPORT_REVISION_MISMATCH'},409);
      const etag=`W/"${kind}-${market}-${value.revision}"`,headers={'ETag':etag,'Cache-Control':'public, max-age=0, must-revalidate'};
      if((request.headers.get('If-None-Match')||'').split(',').some(v=>v.trim()==='*'||v.trim().replace(/^W\//,'')===etag.replace(/^W\//,'')))return new Response(null,{status:304,headers});
      return json(value,200,headers);
    }
    if(url.pathname==='/api/market-status')return json(await marketStatus(store,market));
    if(url.pathname==='/api/snapshot')return json((await classifiedDashboard(store,await dashboard(store,market,context.waitUntil))).snapshot);
    if(url.pathname==='/api/history'){
      const id=url.searchParams.get('id');if(!/^[0-9a-f]{24}$/.test(id||''))return json({error:'物品 ID 无效'},400);
      const result=await history(store,market,id,{waitUntil:context.waitUntil}),etag=`W/"history-${market}-${id}-${await fingerprint(result)}"`;
      const headers={'ETag':etag,'Cache-Control':'public, max-age=60, stale-while-revalidate=300'};
      if((request.headers.get('If-None-Match')||'').split(',').some(value=>value.trim().replace(/^W\//,'')===etag.replace(/^W\//,'')))return new Response(null,{status:304,headers});
      return json(result,200,headers);
    }
    if(url.pathname==='/api/signals')return json((await dashboard(store,market,context.waitUntil)).signals);
    if(url.pathname==='/api/ledger')return json(await profitHistory(store,market));
    if(url.pathname==='/api/collect'){
      const result=await refreshMarket(store,market),full=await publicDashboard(store,result.dashboard),ready=full&&url.searchParams.get('transport')==='split'?splitDashboard(store,full):full;
      return json({...result,dashboard:ready,fetchedAt:result.sourceFetchedAt||ready?.snapshot.fetchedAt||null,
        historyChecked:ready?.signals.checked??0,historyTotal:ready?.signals.total??0,
        ...(!ready?{error:'行情服务暂不可用，请稍后重试'}:{})},ready?200:503,
        result.retryAfterMs?{'Retry-After':String(Math.ceil(result.retryAfterMs/1000))}:{});
    }
    if(url.pathname==='/api/health')return json({ok:true,service:'tarkov-profit-radar',modelVersion:MODEL_VERSION,markets:Object.keys(MARKETS)});
    return json({error:'接口不存在'},404);
  }catch(error){if(error?.code==='TRANSPORT_CAPACITY_EXCEEDED')return json({error:'请使用完整行情接口',code:'TRANSPORT_CAPACITY_EXCEEDED'},413);return json({error:'行情服务暂不可用，请稍后重试'},502);}
}
