import {historyPointSource} from './model.mjs';
// Day files bound publication writes. Only their daily medians enter dashboards.
const DAY=86400000;
export const QUOTE_RETENTION_DAYS=30;
const markets=new Set(['pve','regular','pvp-season']),queues=new WeakMap(),chartCaches=new WeakMap();
const dateOf=time=>new Date(time).toISOString().slice(0,10);
const validDate=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&dateOf(Date.parse(date+'T00:00:00Z'))===date;
const median=values=>{values.sort((a,b)=>a-b);const middle=Math.floor(values.length/2);return values.length%2?values[middle]:(values[middle-1]+values[middle])/2;};
const prefix=market=>{if(!markets.has(market))throw new Error('未知市场');return 'quote-history/'+market+'/';};
function merge(rows){
  const points=new Map();
  for(const row of rows){
    const [time,price,offers,source=1]=row,old=points.get(time);
    if(!Number.isFinite(time))continue;
    if(old&&source===0&&old[3]!==0)continue;
    if(source===3||old?.[3]===3||old&&old[3]!==0&&source!==0&&(old[1]!==price||old[2]!==offers))points.set(time,[time,null,null,3]);
    else points.set(time,[time,price,offers,old?.[3]===2&&source===1?2:source]);
  }
  return [...points.values()].sort((a,b)=>a[0]-b[0]);
}
export function mergeQuotePoints(...sets){
  return merge(sets.flat().map(p=>[p.timestamp,p.priceMin,p.offerCount??null,historyPointSource(p)]))
    .map(([timestamp,priceMin,offerCount,source])=>({timestamp,priceMin,offerCount,source}));
}
async function update(store,key,change){
  if(store.update)return store.update(key,change);
  let pending=queues.get(store);if(!pending){pending=new Map();queues.set(store,pending);}
  const previous=pending.get(key)||Promise.resolve(),work=previous.catch(()=>{}).then(async()=>{
    const next=change(await store.read(key));if(next!==null)await store.write(key,next);
  });
  pending.set(key,work);try{await work;}finally{if(pending.get(key)===work)pending.delete(key);}
}
export async function recordLocalQuotes(store,data,now=Date.now(),{assertOwner=async()=>{},seed,previous}={}){
  const base=prefix(data.market),today=dateOf(now),cutoff=now-QUOTE_RETENTION_DAYS*DAY,batches=new Map(),days={};
  const existing=await store.read(base+'index.json');
  const add=(id,point)=>{
    const timestamp=point[0];if(!Number.isFinite(timestamp)||timestamp<cutoff||timestamp>now+60000)return;
    const date=dateOf(timestamp);if(!batches.has(date))batches.set(date,[]);batches.get(date).push([id,point]);
  };
  if(seed&&!existing)for(const [id,entry] of Object.entries(seed.entries||{})){
    for(const point of entry.summary?.recent||[])if([1,2,3].includes(point[3]))add(id,point);
  }
  for(const item of Object.values(data.items||{})){
    const prior=previous?.market===data.market?previous.items?.[item.id]:null;
    if(existing&&prior&&item.scan===prior.scan&&item.price===prior.price&&item.offers===prior.offers)continue;
    add(item.id,[Date.parse(item.scan),Number.isFinite(item.price)?item.price:null,Number.isFinite(item.offers)?item.offers:null,1]);
  }
  for(const [date,updates] of batches){
    await assertOwner();
    // Store-level conditional updates preserve observations from another publisher.
    await update(store,base+date+'.json',saved=>{
      const day=saved?.market===data.market&&saved.date===date?saved:{version:1,market:data.market,date,revision:0,items:{}};
      let dirty=false;
      for(const [id,point] of updates){
        const previous=day.items[id]||[],next=merge([...previous,point]);
        if(JSON.stringify(next)!==JSON.stringify(previous)){day.items[id]=next;dirty=true;}
      }
      if(dirty)day.revision=(day.revision||0)+1;
      const medians={};
      for(const [id,points] of Object.entries(day.items)){
        const prices=points.filter(([,price,offers,source])=>source!==3&&Number.isFinite(price)&&price>0&&offers>=3).map(p=>p[1]);
        if(prices.length)medians[id]=median(prices);
      }
      days[date]={revision:day.revision,medians};return dirty?day:null;
    });
  }
  await assertOwner();
  let index,expired;
  await update(store,base+'index.json',stored=>{
    index=stored?.market===data.market?stored:{version:1,market:data.market,days:{}};
    let changed=false;
    for(const [date,day] of Object.entries(days))if(!index.days[date]||day.revision>index.days[date].revision){index.days[date]=day;changed=true;}
    expired=Object.keys(index.days).filter(date=>validDate(date)&&Date.parse(date+'T00:00:00Z')+DAY<=cutoff);
    return changed?index:null;
  });
  // A day is deleted only after every observation in it is at least 30 days old.
  for(const date of expired){await assertOwner();await store.delete(base+date+'.json');}
  if(expired.length)await update(store,base+'index.json',stored=>{
    index=stored;for(const date of expired)delete index.days[date];return index;
  });
  const daily={};
  for(const [date,{medians}] of Object.entries(index.days)){
    if(!validDate(date)||date>=today)continue;
    const day=Math.floor(Date.parse(date+'T00:00:00Z')/DAY);
    for(const [id,price] of Object.entries(medians))if(Number.isFinite(price)&&price>0)(daily[id]??=[]).push([day,price]);
  }
  return daily;
}
export async function readLocalQuotes(store,market,id,now=Date.now()){
  const base=prefix(market),index=await store.read(base+'index.json'),cutoff=now-QUOTE_RETENTION_DAYS*DAY;
  if(index?.market!==market)return [];
  const dates=Object.keys(index.days).filter(date=>validDate(date)&&Date.parse(date+'T00:00:00Z')+DAY>cutoff).sort();
  const revision=JSON.stringify(dates.map(date=>[date,index.days[date].revision])),key=market+'/'+id;
  let cache=chartCaches.get(store);if(!cache){cache=new Map();chartCaches.set(store,cache);}
  let saved=cache.get(key);
  if(saved?.revision!==revision){
    const points=[];
    for(let n=0;n<dates.length;n+=4){
      const days=await Promise.all(dates.slice(n,n+4).map(date=>store.read(base+date+'.json')));
      for(const day of days)if(day?.market===market)for(const [timestamp,priceMin,offerCount,source] of day.items?.[id]||[])points.push({timestamp,priceMin,offerCount,source});
    }
    saved={revision,points:points.sort((a,b)=>a.timestamp-b.timestamp)};
  }
  // Cache selected items, never thirty whole-market day files.
  cache.delete(key);cache.set(key,saved);while(cache.size>64)cache.delete(cache.keys().next().value);
  return saved.points.filter(p=>p.timestamp>=cutoff&&p.timestamp<=now+60000);
}

// Validate authoritative day files and derive their compact index metadata.
export function quoteDayIndex(day,market,date){
  if(day?.market!==market||day.date!==date||!validDate(date)||!day.items||typeof day.items!=='object'||Array.isArray(day.items))return null;
  const medians={};
  for(const [id,points] of Object.entries(day.items)){
    if(!Array.isArray(points)||points.some(p=>!Array.isArray(p)||!Number.isFinite(p[0])||Math.abs(p[0])>8640000000000000||dateOf(p[0])!==date))return null;
    const prices=points.filter(([,price,offers,source])=>source!==3&&Number.isFinite(price)&&price>0&&offers>=3).map(p=>p[1]);
    if(prices.length)medians[id]=median(prices);
  }
  return {revision:Number.isFinite(day.revision)?day.revision:0,medians};
}
