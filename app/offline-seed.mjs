import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {DASHBOARD_VERSION} from './dashboard.mjs';
import {MARKETS,MODEL_VERSION} from './model.mjs';

// Install only an initial, read-only view. The collector owns snapshot/, quote
// history and leases. Never let bundled prices count as a new local observation.
export async function installMarketSeed(store,directory){
  for(const market of Object.keys(MARKETS)){
    const key='dashboard/'+market+'.json',statusKey='market-status/'+market+'.json';
    const prior=await store.read(key);
    if(prior&&!prior.snapshot?.offlineSeed)continue;
    if(await store.read('snapshot/'+market+'.json'))continue;
    let body;
    try{body=await readFile(join(directory,market+'.json'));}
    catch(error){if(error.code==='ENOENT')continue;throw error;}
    const snapshot=JSON.parse(body),at=snapshot.fetchedAt;
    if(snapshot.market!==market||snapshot.modelVersion!==MODEL_VERSION||snapshot.version!==2||
       !Number.isFinite(Date.parse(at))||!snapshot.items||!Object.keys(snapshot.items).length)
      throw new Error('Invalid market seed: '+market);
    if(prior&&Date.parse(prior.snapshot.fetchedAt)>Date.parse(at))continue;
    const revision='seed-'+createHash('sha256').update(body).digest('hex').slice(0,32);
    const status={market,revision,priceRevision:revision,publishedAt:at,sourceFetchedAt:at};
    if(prior?.revision!==revision){
      await store.write(key,{...status,version:DASHBOARD_VERSION,modelVersion:MODEL_VERSION,
        preparedAt:at,snapshot:{...snapshot,offlineSeed:true},ledger:[],
        signals:{version:5,entries:{},checkedAt:null,checked:0,total:0}});
    }
    if((await store.read(statusKey))?.revision!==revision)await store.write(statusKey,status);
  }
}
