import {createHash} from 'node:crypto';
export const TRANSPORT_VERSION=1;
export const CATALOG_ITEM_FIELDS=new Set(['name','shortName','english','slug','category','image','art','types','sourceCategories','width','height','stack','defaultPreset','baseItem','default','isPreset','uses','containsItems','maxDurability','units','eventOnly','currencyOnly','excluded']);
const caches=new WeakMap(),cores=new WeakMap(),MAX_BYTES=48*1024*1024;
const revision=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);
function cacheFor(store){let cache=caches.get(store);if(!cache){cache=new Map();caches.set(store,cache);}return cache;}
function remember(store,kind,value){
  const cache=cacheFor(store),key=`${kind}/${value.market}/${value.revision}`;
  if(cache.has(key)){const entry=cache.get(key);cache.delete(key);cache.set(key,entry);return entry.value;}
  const bytes=Buffer.byteLength(JSON.stringify(value));
  if(bytes>16*1024*1024)throw Object.assign(new Error('Transport dependency exceeds capacity'),{code:'TRANSPORT_CAPACITY_EXCEEDED'});
  cache.set(key,{value,bytes});
  // Two versions per dependency and market. Capacity eviction never removes
  // either version of the dependency currently being published.
  const prefix=`${kind}/${value.market}/`,matching=[...cache.keys()].filter(k=>k.startsWith(prefix));
  while(matching.length>2)cache.delete(matching.shift());
  let total=[...cache.values()].reduce((n,e)=>n+e.bytes,0);
  for(const [old,entry] of cache){if(total<=MAX_BYTES)break;if(old.startsWith(prefix))continue;cache.delete(old);total-=entry.bytes;}
  return value;
}
export function dependency(store,kind,market,rev){return cacheFor(store).get(`${kind}/${market}/${rev}`)?.value||null;}
export function splitDashboard(store,ready,now=Date.now()){
  const day=new Date(now).toISOString().slice(0,10),cached=cores.get(ready);
  if(cached?.day===day&&dependency(store,'catalog',ready.market,cached.value.catalogRevision)&&dependency(store,'ledger',ready.market,cached.value.ledgerRevision))return cached.value;
  const {items,...top}=ready.snapshot,catalogItems={},dynamicItems={};
  for(const [id,item] of Object.entries(items)){
    const fixed={},dynamic={};for(const [key,value] of Object.entries(item))(CATALOG_ITEM_FIELDS.has(key)?fixed:dynamic)[key]=value;
    catalogItems[id]=fixed;dynamicItems[id]=dynamic;
  }
  // Trader reset times change even when every item is identical.
  const fixed={items:catalogItems};for(const key of ['stations','tasks'])if(Object.hasOwn(top,key)){fixed[key]=top[key];delete top[key];}
  const catalogBody={modelVersion:ready.modelVersion,market:ready.market,snapshot:fixed};
  const catalog=remember(store,'catalog',{transportVersion:1,...catalogBody,revision:revision(catalogBody)});
  const today=new Date(now).toISOString().slice(0,10),cutoff=new Date(now-30*86400000).toISOString().slice(0,10);
  const records=(ready.ledger||[]).filter(d=>d.date>=cutoff&&d.date<today).map(d=>({date:d.date,rows:Object.fromEntries(Object.entries(d.rows||{}).map(([id,r])=>[id,{version:r.version,count:r.count,min:r.min}]))}));
  const ledgerBody={modelVersion:ready.modelVersion,market:ready.market,records};
  const ledger=remember(store,'ledger',{transportVersion:1,...ledgerBody,revision:revision(ledgerBody)});
  const {ledger:ignored,...core}=ready;
  const value={...core,transportVersion:1,snapshot:{...top,items:dynamicItems},catalogRevision:catalog.revision,ledgerRevision:ledger.revision};
  cores.set(ready,{day,value});return value;
}
