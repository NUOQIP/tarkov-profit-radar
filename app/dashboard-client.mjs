// Only public market bundles are persisted here. Account data never enters this cache.
const MARKETS=new Set(['pve','regular','pvp-season']);
const MAX_AGE=86400000;
function valid(entry,market,now){
  const value=entry?.value;
  return MARKETS.has(market)&&value?.version===2&&value.market===market&&value.snapshot?.market===market&&
    value.snapshot.items&&value.signals?.entries&&Number.isFinite(entry.savedAt)&&now-entry.savedAt>=0&&now-entry.savedAt<MAX_AGE;
}
export function browserDashboardStore(indexedDB=globalThis.indexedDB){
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
export function createDashboardClient({fetcher=globalThis.fetch,store=browserDashboardStore(),now=Date.now,modelVersion,onModelMismatch=()=>{}}={}){
  const memory=new Map(),reads=new Map(),dependencies=new Map();
  const capacity=error=>error.status===413&&error.code==="TRANSPORT_CAPACITY_EXCEEDED";
  const persist=(key,value)=>Promise.resolve().then(()=>store.write(key,value)).catch(()=>{});
  function checkModel(value){if(modelVersion&&value?.modelVersion&&value.modelVersion!==modelVersion){const recovering=onModelMismatch(value.modelVersion)===true;throw Object.assign(new Error("行情版本已更新"),{code:"MODEL_MISMATCH",recovering});}}
  async function dependency(kind,core,{signal}={}){
    const revision=core[kind+"Revision"],key=[kind,core.market,core.modelVersion,revision].join(":");
    let entry=dependencies.get(key);
    if(!entry){try{entry=await store.read(kind+":"+core.market);}catch{}}
    const matches=v=>v?.transportVersion===1&&v.market===core.market&&v.modelVersion===core.modelVersion&&v.revision===revision;
    const complete=v=>kind==="catalog"?v?.snapshot?.items&&Object.keys(core.snapshot.items).every(id=>v.snapshot.items[id]&&typeof v.snapshot.items[id]==="object"&&Object.keys(v.snapshot.items[id]).length>0):Array.isArray(v?.records);
    signal?.throwIfAborted();
    if(matches(entry?.value)&&complete(entry.value)){dependencies.set(key,entry);return entry.value;}
    const response=await fetcher("/api/"+kind+"?market="+encodeURIComponent(core.market)+"&transport=split&revision="+encodeURIComponent(revision),{signal,credentials:"omit",cache:"reload"});
    const value=await response.json();signal?.throwIfAborted();
    if(!response.ok)throw Object.assign(new Error(value.error||"行情资料读取失败"),{status:response.status,code:value.code});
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
    const response=await fetcher('/api/'+path+'?market='+encodeURIComponent(market)+(path==='collect'?'&transport=split':''),{signal,credentials:'omit',cache:'no-store'});
    const value=await response.json();signal?.throwIfAborted();
    if(!response.ok)throw Object.assign(new Error(value.error||value.warning||'行情读取失败'),{status:response.status,code:value.code});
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
  async function load(market,{signal}={},attempt=0,legacy=false){
    if(!MARKETS.has(market))throw new Error('未知市场');
    const cached=memory.get(market),headers=cached?.etag?{'If-None-Match':cached.etag}:{},url='/api/dashboard?market='+encodeURIComponent(market)+(legacy?'':'&transport=split');
    let response=await fetcher(url,{signal,headers,credentials:'omit',cache:'no-cache'});
    if(response.status===304){
      if(usable(cached,market))return cached.value;
      response=await fetcher(url,{signal,credentials:'omit',cache:'reload'});
    }
    const value=await response.json();
    signal?.throwIfAborted();
    if(!response.ok){const error=Object.assign(new Error(value.error||'行情读取失败'),{status:response.status,code:value.code});if(capacity(error)&&!legacy)return load(market,{signal},attempt+1,true);throw error;}
    // Persistence is best effort; quota limits must not block displaying the market.
    try{return accept(market,await assemble(value,{signal}),response.headers.get('etag'));}
    catch(error){if(error.status===409&&attempt<1)return load(market,{signal},attempt+1,legacy);if((capacity(error)||[404,409].includes(error.status))&&!legacy)return load(market,{signal},attempt+1,true);throw error;}
  }
  return {read,load,status,collect,ledger};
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
    request.promise=Promise.resolve().then(()=>{controller.signal.throwIfAborted();return load(key,controller.signal);}).then(value=>{
      controller.signal.throwIfAborted();entries.delete(key);entries.set(key,{value,receivedAt:now()});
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
