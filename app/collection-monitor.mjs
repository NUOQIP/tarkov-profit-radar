const MARKETS=new Set(['pve','regular','pvp-season']);
const STATES=new Set(['updated','unchanged','failed']);
const STAGES=new Set(['price_queue','request_queue','fetch','response','body','parse','retry_wait','source_batch','cache_read','normalize','source_commit','snapshot_commit','publication','lease','coordination']);
const TYPES=new Set(['timeout','connection','http','rate_limited','parse','invalid_data','queue_full','round_deadline','batch_cancelled','lease_lost','storage','internal']);
const SOURCES=new Set(['items','items_zh','items_en','traders','hideout','barters','crafts','tasks','tasks_zh']);
const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const increment=value=>Math.min(Number.MAX_SAFE_INTEGER,count(value)+1);
export async function recordCollectionRun(store,market,result,{log=console.info,warn=console.warn}={}){
  if(!MARKETS.has(market)||!STATES.has(result.status))return;
  const completedAt=Number.isFinite(result.completedAt)?result.completedAt:Date.now();
  const failure=result.failure;
  // Operational records contain fixed field names and enums, never upstream bodies or error messages.
  const startedAt=Number.isFinite(result.startedAt)?result.startedAt:completedAt;
  const run={startedAt,completedAt,
    elapsedMs:Math.max(0,completedAt-startedAt),status:result.status,
    sourceFetchedAt:Number.isFinite(Date.parse(result.sourceFetchedAt))?new Date(result.sourceFetchedAt).toISOString():null,
    failure:failure?{stage:STAGES.has(failure.stage)?failure.stage:'coordination',
      errorType:TYPES.has(failure.errorType)?failure.errorType:'internal',endpoint:SOURCES.has(failure.endpoint)?failure.endpoint:null,
      attempt:Math.min(2,count(failure.attempt)),httpStatus:Number.isInteger(failure.httpStatus)&&failure.httpStatus>=100&&failure.httpStatus<=599?failure.httpStatus:null}:null};
  log(JSON.stringify({event:'collection_round',market,...run}));
  try{
    const key=`collection-status/${market}.json`,change=old=>{
      const prior=old?.version===1&&old.market===market?old:null;
      return {version:1,market,runs:increment(prior?.runs),successes:count(prior?.successes)+(run.status==='failed'?0:1),
        failures:count(prior?.failures)+(run.status==='failed'?1:0),
        consecutiveFailures:run.status==='failed'?increment(prior?.consecutiveFailures):0,
        lastSuccessAt:run.status==='failed'?prior?.lastSuccessAt??null:completedAt,
        lastFailure:run.status==='failed'?run:prior?.lastFailure??null,
        recent:[...(Array.isArray(prior?.recent)?prior.recent:[]),run].slice(-60)};
    };
    if(store.update)await store.update(key,change);else await store.write(key,change(await store.read(key)));
  }catch{warn(JSON.stringify({event:'collection_status_persistence_failed',market}));}
}
