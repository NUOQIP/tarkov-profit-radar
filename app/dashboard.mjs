import { MODEL_VERSION, SIGNAL_PROVENANCE_VERSION, summarizeHistory, mergeRecentQuotes, analyzeHistorySummary, applyEventMetadata, applyCategoryMetadata } from './model.mjs';

export const DASHBOARD_VERSION = 2;
// Keep all source items; omit fields and lower trader bids the UI never uses.
export function compactSnapshot(data) {
  data=applyCategoryMetadata(applyEventMetadata(data));
  const items=Object.fromEntries(Object.entries(data.items).map(([id,item])=>{
    const {url,wiki,sourceCategories,sell,buy,...rest}=item;
    const best=(sell||[]).filter(x=>Number.isFinite(x.priceRUB)&&x.priceRUB>0).reduce((a,b)=>!a||b.priceRUB>a.priceRUB?b:a,null);
    return [id,{...rest,sourceCategories:(sourceCategories||[]).filter(k=>['5447e0e74bdc2d3c308b4567','567849dd4bdc2d150f8b456e','5448ecbe4bdc2d60728b4568'].includes(k)),
      sell:best?[{trader:best.trader,priceRUB:best.priceRUB}]:[],
      buy:(buy||[]).map(({trader,priceRUB,currency,minTraderLevel,buyLimit,taskUnlock,gameEditions})=>({trader,priceRUB,currency,minTraderLevel,buyLimit,taskUnlock,gameEditions}))}];
  }));
  return {...data,items};
}

export function compactSignals(book,data,now=Date.now()) {
  const entries={},today=Math.floor(now/86400000);
  for(const id of new Set([...Object.keys(book?.entries||{}),...Object.keys(data.items)])){
    const item=data.items[id],entry=book?.entries?.[id];if(!item)continue;
    const scan=Date.parse(item.scan);
    if(!entry&&(!Number.isFinite(item.price)||item.price<=0||item.currencyOnly||item.types?.includes('noFlea')||
      !Number.isFinite(scan)||scan<now-36*3600000||scan>now+60000))continue;
    const summary=entry?.summary||(entry?.points?summarizeHistory(entry.points,item,now,entry.at):{daily:[],recent:[]});
    const at=Number.isFinite(entry?.at)?entry.at:Number.isFinite(summary.at)?summary.at:null;
    // Expiry revokes today's qualification, not the underlying source evidence.
    // Old wall-clock resets cannot be used as v5 observation timestamps.
    const next={version:5,historyVersion:summary.historyVersion===5?5:0,
      provenanceVersion:summary.provenanceVersion===SIGNAL_PROVENANCE_VERSION?SIGNAL_PROVENANCE_VERSION:0,at,
      daily:(summary.daily||[]).filter(([date,price])=>date>=today-30&&date<today&&Number.isFinite(price)&&price>0),
      recent:mergeRecentQuotes(summary.recent,item,now)};
    if(!next.daily.length&&!next.recent.length)continue;
    entries[id]={at,summary:next,state:analyzeHistorySummary(next,item,data,{maxProgress:true,includeEvents:true,intelligence:3},now).state};
  }
  return {version:5,entries,checkedAt:book?.checkedAt||null,checked:Object.values(entries).filter(entry=>Number.isFinite(entry.at)).length,total:book?.total||0};
}

export function makeDashboard(data,book,ledger,now=Date.now()) {
  return {version:DASHBOARD_VERSION,modelVersion:MODEL_VERSION,market:data.market,preparedAt:new Date(now).toISOString(),
    snapshot:compactSnapshot(data),signals:compactSignals(book,data,now),ledger:ledger.records||[]};
}
