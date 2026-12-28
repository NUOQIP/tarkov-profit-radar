// Only public market bundles are persisted here. Account data never enters this cache.
const MARKETS=new Set(['pve','regular','pvp-season']);
const MAX_AGE=86400000;
function valid(entry,market,now){
  const value=entry?.value;
  return MARKETS.has(market)&&value?.version===2&&value.market===market&&value.snapshot?.market===market&&
    value.snapshot.items&&value.signals?.entries&&Number.isFinite(entry.savedAt)&&now-entry.savedAt>=0&&now-entry.savedAt<MAX_AGE;
}
export function browserDashboardStore(indexedDB){
  // Reading the property itself can throw in a restricted webview.
  if(indexedDB===undefined){try{indexedDB=globalThis.indexedDB;}catch{indexedDB=null;}}
  let opening;
  function open(){
    if(!opening)opening=new Promise(resolve=>{
      if(!indexedDB){resolve(null);return;}
      let settled=false;
      const done=db=>{if(settled){db?.close();return;}settled=true;clearTimeout(timer);resolve(db);};
      const timer=setTimeout(()=>done(null),300);
      try{
        const request=indexedDB.open('loot-radar-public-market',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('dashboards');
        request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>db.close();done(db);};
        request.onerror=request.onblocked=()=>done(null);
      }catch{done(null);}
    });
    return opening;
  }
  async function run(mode,key,value){
    const db=await open();if(!db)return null;
    return new Promise(resolve=>{
      let settled=false,result=null;
      const done=value=>{if(!settled){settled=true;clearTimeout(timer);resolve(value);}};
      const timer=setTimeout(()=>done(null),mode==='readonly'?300:1500);
      try{
        const tx=db.transaction('dashboards',mode),store=tx.objectStore('dashboards');
        const request=mode==='readonly'?store.get(key):store.put(value,key);
        request.onsuccess=()=>{result=request.result;};
        tx.oncomplete=()=>done(result);tx.onerror=tx.onabort=()=>done(null);
      }catch{done(null);}
    });
  }
  return {read:key=>run('readonly',key),write:(key,value)=>run('readwrite',key,value)};
}
function checkAbort(signal){
  if(signal?.aborted)throw signal.reason||new DOMException('Cancelled','AbortError');
}
// Keep cancellation usable in browsers without AbortSignal.any/timeout.
export async function withTimeout(parent,ms,run){
  checkAbort(parent);
  const controller=new AbortController(),cancel=()=>controller.abort();
  parent?.addEventListener('abort',cancel,{once:true});
  let timer,expired=false;
  function reset(delay=ms){
    clearTimeout(timer);
    if(delay>0)timer=setTimeout(()=>{expired=true;cancel();},delay);
  }
  reset();
  try{
    const value=await run(controller.signal,reset);
    checkAbort(controller.signal);
    return value;
  }catch(error){
    checkAbort(parent);
    if(expired)throw new DOMException('行情连接超时','TimeoutError');
    throw error;
  }finally{
    clearTimeout(timer);parent?.removeEventListener('abort',cancel);
  }
}
function retryPause(ms,signal){
  checkAbort(signal);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},ms);
    function cancel(){clearTimeout(timer);reject(signal.reason||new DOMException('Cancelled','AbortError'));}
    signal?.addEventListener('abort',cancel,{once:true});
  });
}
const transient=error=>error.status?[408,500,502,503,504,520,521,522,523,524].includes(error.status)
  :['TimeoutError','TypeError','SyntaxError'].includes(error.name);
export function createDashboardClient({fetcher=globalThis.fetch,store=browserDashboardStore(),now=Date.now,modelVersion,onModelMismatch=()=>{},connectMs=15000,bodyMs=20000,retryMs=750}={}){
  const memory=new Map(),reads=new Map(),dependencies=new Map();
  // Retry only the interrupted read. Neither a retry nor a reconnect starts collection.
  async function getJson(url,options,{timed=true,retry=timed,allow304=false}={}){
    for(let attempt=0;;attempt++){
      try{
        return await withTimeout(options.signal,timed?connectMs:0,async(signal,reset)=>{
          const response=await fetcher(url,{...options,signal,credentials:'omit'});
          if(allow304&&response.status===304)return {response};
          if(timed)reset(bodyMs);
          if(!response.ok){
            const value=await response.json().catch(()=>null);
            const header=response.headers.get('retry-after');
            const wait=header&&(Number.isFinite(Number(header))?Number(header)*1000:Date.parse(header)-now());
            throw Object.assign(new Error(value?.error||value?.warning||'行情读取失败'),{
              status:response.status,code:value?.code,retryAfterMs:Math.max(0,wait||0)
            });
          }
          // A slow but active download must not lose its progress to a wall-clock timeout.
          if(!timed||!response.body?.getReader)return {response,value:await response.json()};
          const reader=response.body.getReader(),decoder=new TextDecoder();
          let text='';
          try{
            for(;;){
              const chunk=await reader.read();
              if(chunk.done)break;
              checkAbort(signal);reset(bodyMs);
              text+=decoder.decode(chunk.value,{stream:true});
            }
          }finally{reader.releaseLock();}
          return {response,value:JSON.parse(text+decoder.decode())};
        });
      }catch(error){
        checkAbort(options.signal);
        if(!retry||attempt||error.retryAfterMs||!transient(error))throw error;
        await retryPause(retryMs,options.signal);
      }
    }
  }
  const capacity=error=>error.status===413&&error.code==="TRANSPORT_CAPACITY_EXCEEDED";
  const persist=(key,value)=>Promise.resolve().then(()=>store.write(key,value)).catch(()=>{});
  function checkModel(value){if(modelVersion&&value?.modelVersion&&value.modelVersion!==modelVersion){const recovering=onModelMismatch(value.modelVersion)===true;throw Object.assign(new Error("行情版本已更新"),{code:"MODEL_MISMATCH",recovering});}}
  const dependencyUrl=(kind,market)=>'/api/'+kind+'?market='+encodeURIComponent(market)+'&transport=split';
  async function firstCatalog(market,signal){
    let saved;
    try{saved=await store.read('catalog:'+market);}catch{}
    checkAbort(signal);
    if(saved?.value?.market===market&&saved.value.snapshot?.items)return {value:saved.value,stored:true};
    // Reserve the second attempt for the exact revision returned by the dashboard.
    return getJson(dependencyUrl('catalog',market),{signal,cache:'reload'},{retry:false});
  }
  async function dependency(kind,core,{signal,catalogRead}={}){
    const revision=core[kind+"Revision"],key=[kind,core.market,core.modelVersion,revision].join(":");
    let entry=dependencies.get(key);
    if(!entry&&!catalogRead){try{entry=await store.read(kind+":"+core.market);}catch{}}
    const matches=v=>v?.transportVersion===1&&v.market===core.market&&v.modelVersion===core.modelVersion&&v.revision===revision;
    const complete=v=>kind==="catalog"?v?.snapshot?.items&&Object.keys(core.snapshot.items).every(id=>v.snapshot.items[id]&&typeof v.snapshot.items[id]==="object"&&Object.keys(v.snapshot.items[id]).length>0):Array.isArray(v?.records);
    checkAbort(signal);
    if(matches(entry?.value)&&complete(entry.value)){dependencies.set(key,entry);return entry.value;}
    const early=kind==='catalog'&&catalogRead?await catalogRead:null;
    checkAbort(signal);
    if(early?.error){
      if(early.error.retryAfterMs||(!transient(early.error)&&![404,409].includes(early.error.status)))throw early.error;
      await retryPause(retryMs,signal);
    }
    // A collection may have finished between the two requests. Only join an exact match.
    let value=early?.value;
    if(!matches(value)||!complete(value)){
      ({value}=await getJson(dependencyUrl(kind,core.market)+'&revision='+encodeURIComponent(revision),{signal,cache:'reload'},{retry:!early||early.stored===true}));
    }
    checkAbort(signal);
    checkModel(value);if(!matches(value))throw Object.assign(new Error("行情资料版本不一致"),{status:409});
    if(!complete(value))throw new Error("行情资料不完整");
    entry={value,savedAt:now()};dependencies.set(key,entry);
    while(dependencies.size>12)dependencies.delete(dependencies.keys().next().value);
    persist(kind+":"+core.market,entry);return value;
  }
  async function assemble(core,options){
    checkModel(core);if(core.transportVersion!==1)return core;
    const catalog=await dependency("catalog",core,options),dynamic=core.snapshot;
    const items=Object.fromEntries(Object.entries(dynamic.items).map(([id,item])=>[id,{...catalog.snapshot.items[id],...item}]));
    return {...core,snapshot:{...catalog.snapshot,...dynamic,items},ledger:null};
  }
  async function ledger(core,options){if(core.transportVersion!==1)return core.ledger||[];try{return (await dependency("ledger",core,options)).records;}catch(error){if(!capacity(error))throw error;return (await load(core.market,options,1,true)).ledger||[];}}
  const usable=(entry,market)=>valid(entry,market,now())&&(!modelVersion||entry.value.modelVersion===modelVersion);
  function accept(market,value,etag=null){
    if(modelVersion&&value?.modelVersion&&value.modelVersion!==modelVersion){const recovering=onModelMismatch(value.modelVersion)===true;const error=new Error("行情版本已更新");error.code="MODEL_MISMATCH";error.recovering=recovering;throw error;}
    const entry={value,etag,savedAt:now()};
    if(!usable(entry,market))throw new Error('行情数据不完整');
    memory.set(market,entry);
    Promise.resolve().then(()=>store.write(market,entry)).catch(()=>{});
    return value;
  }
  async function request(path,market,{signal}={}){
    if(!MARKETS.has(market))throw new Error('未知市场');
    const {value}=await getJson('/api/'+path+'?market='+encodeURIComponent(market)+(path==='collect'?'&transport=split':''),{signal,cache:'no-store'},{timed:false});
    checkAbort(signal);
    if(value.market!==market)throw new Error('行情市场不一致');
    return value;
  }
  async function status(market,options){
    const value=await request('market-status',market,options);
    if(value.revision==null)throw new Error('行情版本暂不可用');
    return value;
  }
  async function collect(market,options){
    let value;try{value=await request('collect',market,options);}catch(error){if(!capacity(error))throw error;return {market,status:'recovered',dashboard:await load(market,options,1,true)};}
    if(!['updated','unchanged','cooldown','failed'].includes(value.status))throw new Error('刷新状态不完整');
    // A failed collection must not replace a successful cached snapshot.
    if(value.status!=='failed'&&value.dashboard){try{value.dashboard=await assemble(value.dashboard,options);accept(market,value.dashboard);}catch(error){if(capacity(error))value.dashboard=await load(market,options,1,true);else if([404,409].includes(error.status))value.dashboard=await load(market,options);else throw error;}}
    return value;
  }
  async function read(market){
    if(!MARKETS.has(market))return null;
    let entry=memory.get(market);
    if(!entry){
      if(!reads.has(market))reads.set(market,Promise.resolve().then(()=>store.read(market)).catch(()=>null).finally(()=>reads.delete(market)));
      entry=await reads.get(market);
      // A newer network response may have arrived while IndexedDB was reading.
      entry=memory.get(market)||entry;
      if(usable(entry,market))memory.set(market,entry);
    }
    return usable(entry,market)?entry.value:null;
  }
  async function load(market,{signal,prefetchCatalog=false}={},attempt=0,legacy=false){
    if(!MARKETS.has(market))throw new Error('未知市场');
    const cached=memory.get(market),headers=cached?.etag?{'If-None-Match':cached.etag}:{},url='/api/dashboard?market='+encodeURIComponent(market)+(legacy?'':'&transport=split');
    checkAbort(signal);
    const controller=prefetchCatalog&&!legacy&&!usable(cached,market)?new AbortController():null;
    const cancel=()=>controller?.abort();
    if(controller)signal?.addEventListener('abort',cancel,{once:true});
    const catalogRead=controller&&firstCatalog(market,controller.signal).catch(error=>({error}));
    try{
      let {response,value}=await getJson(url,{signal,headers,cache:'no-cache'},{allow304:true});
      checkAbort(signal);
      if(response.status===304){
        if(usable(cached,market))return cached.value;
        ({response,value}=await getJson(url,{signal,cache:'reload'}));
      }
      if(value?.market!==market||value.snapshot?.market!==market)throw new Error('行情市场不一致');
      const bundle=await assemble(value,{signal,catalogRead});
      checkAbort(signal);
      return accept(market,bundle,response.headers.get('etag'));
    }catch(error){
      checkAbort(signal);
      if(error.status===409&&attempt<1)return load(market,{signal},attempt+1,legacy);
      if((capacity(error)||[404,409].includes(error.status))&&!legacy)return load(market,{signal},attempt+1,true);
      throw error;
    }finally{
      cancel();signal?.removeEventListener('abort',cancel);
    }
  }
  return {read,load,status,collect,ledger,discard:market=>memory.delete(market)};
}

// One bounded pair survives reload, while a later client/server release can recover again.
export function createModelRecovery({modelVersion,storage,reload=()=>globalThis.location.reload()}={}){
  if(storage===undefined){try{storage=globalThis.sessionStorage;}catch{storage=null;}}
  let attemptedPair=null;
  return function recover(remoteVersion){
    if(!modelVersion||!remoteVersion||modelVersion===remoteVersion)return false;
    const pair=JSON.stringify([modelVersion,remoteVersion]);
    if(attemptedPair===pair)return false;
    attemptedPair=pair;
    try{if(storage.getItem('loot-radar-model-reload')===pair)return false;storage.setItem('loot-radar-model-reload',pair);}catch{return false;}
    try{reload();return true;}catch{return false;}
  };
}
// Public item history only; receivedAt is deliberately independent of upstream at.
export function createHistoryCache({load,now=Date.now,ttl=300000,maxEntries=64}={}){
  const entries=new Map(),requests=new Map();
  function peek(key){const hit=entries.get(key);if(!hit)return;entries.delete(key);entries.set(key,hit);return hit.value;}
  function cancel(){for(const request of requests.values())request.controller.abort();requests.clear();}
  function invalidateMarket(market){
    const prefix=market+':';
    for(const [key,hit] of entries)if(key.startsWith(prefix))hit.receivedAt=-Infinity;
    for(const [key,request] of requests)if(key.startsWith(prefix)){request.controller.abort();requests.delete(key);}
  }
  async function get(key,{force=false}={}){
    const hit=entries.get(key),age=hit?now()-hit.receivedAt:Infinity;if(!force&&hit&&age>=0&&age<ttl)return peek(key);
    if(requests.has(key)){if(!force)return requests.get(key).promise;requests.get(key).controller.abort();}
    const controller=new AbortController(),request={controller};
    request.promise=Promise.resolve().then(()=>{checkAbort(controller.signal);return load(key,controller.signal);}).then(value=>{
      checkAbort(controller.signal);entries.delete(key);entries.set(key,{value,receivedAt:now()});
      while(entries.size>maxEntries)entries.delete(entries.keys().next().value);
      return value;
    }).finally(()=>{if(requests.get(key)===request)requests.delete(key);});
    requests.set(key,request);return request.promise;
  }
  return {get,peek,cancel,invalidateMarket};
}

// Recover an evicted archive through one ordinary core read per rejected version.
export function createLedgerRecovery({isBusy,refresh,schedule=setTimeout,cancel=clearTimeout}={}){
  let timer=null,generation=0;
  const attempted=new Set();
  function reset(){generation++;if(timer!==null)cancel(timer);timer=null;}
  function request(key){
    if(attempted.has(key))return false;
    attempted.add(key);while(attempted.size>12)attempted.delete(attempted.values().next().value);
    reset();const token=generation;
    const run=()=>{timer=null;if(token!==generation)return;if(isBusy()){timer=schedule(run,250);return;}refresh();};
    timer=schedule(run,0);return true;
  }
  return {request,cancel:reset};
}
