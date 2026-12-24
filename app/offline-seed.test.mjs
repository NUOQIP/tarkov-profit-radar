import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localStore} from './local-store.mjs';
import {installMarketSeed} from './offline-seed.mjs';
import {MARKETS,MODEL_VERSION,EVENT_METADATA_VERSION,CATEGORY_METADATA_VERSION} from './model.mjs';
import {dashboard,marketStatus,handleApi} from './data-service.mjs';

const example=(market,at='2026-01-01T00:00:00.000Z')=>({
  market,version:2,modelVersion:MODEL_VERSION,fetchedAt:at,eventMetadataVersion:EVENT_METADATA_VERSION,
  categoryMetadataVersion:CATEGORY_METADATA_VERSION,items:{a:{id:'a',name:market,price:100}},
});
async function prepare(t){
  const dir=await mkdtemp(join(tmpdir(),'loot-radar-seed-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=localStore(join(dir,'data'));
  const seed=(market,value=example(market))=>writeFile(join(dir,market+'.json'),JSON.stringify(value));
  return {dir,store,seed};
}
test('a fresh install can read all markets without fetching or creating artificial history',async t=>{
  const {dir,store,seed}=await prepare(t);
  for(const market of Object.keys(MARKETS))await seed(market);
  await installMarketSeed(store,dir);
  for(const market of Object.keys(MARKETS)){
    const loaded=await dashboard(store,market),state=await marketStatus(store,market);
    assert.equal(loaded.snapshot.offlineSeed,true);
    assert.equal(loaded.snapshot.items.a.name,market);
    assert.equal(state.sourceFetchedAt,example(market).fetchedAt);
    assert.equal(state.revision,loaded.revision+'-c0');
    assert.deepEqual(loaded.signals.entries,{});assert.deepEqual(loaded.ledger,[]);
    for(const kind of ['snapshot','refresh-lease','signals','collection-status'])
      assert.equal(await store.read(kind+'/'+market+'.json'),null);
    const res=await handleApi(new Request('http://localhost/api/dashboard?market='+market+'&transport=split'),store);
    assert.equal(res.status,200);
    assert.equal((await res.json()).snapshot.offlineSeed,true);
  }
});
test('upgrades preserve collected markets, real snapshots and settings',async t=>{
  const {dir,store,seed}=await prepare(t);
  await seed('pve');await seed('regular');
  await store.write('dashboard/pve.json',{snapshot:{market:'pve',userData:'keep'}});
  await store.write('snapshot/regular.json',{market:'regular'});
  await store.write('admin/item-overrides.json',{revision:42});
  await installMarketSeed(store,dir);
  assert.equal((await store.read('dashboard/pve.json')).snapshot.userData,'keep');
  assert.equal(await store.read('dashboard/regular.json'),null);
  assert.equal(await store.read('market-status/pve.json'),null);
  assert.equal((await store.read('admin/item-overrides.json')).revision,42);
});
test('reject a mismatched market and never roll back a newer offline snapshot',async t=>{
  const {dir,store,seed}=await prepare(t);
  await seed('pve',example('regular'));
  await assert.rejects(installMarketSeed(store,dir),/Invalid market/);
  assert.equal(await store.read('dashboard/pve.json'),null);
  await seed('pve');await installMarketSeed(store,dir);
  const first=await store.read('market-status/pve.json');
  await seed('pve',example('pve','2025-01-01T00:00:00.000Z'));
  await installMarketSeed(store,dir);
  assert.deepEqual(await store.read('market-status/pve.json'),first);
});
