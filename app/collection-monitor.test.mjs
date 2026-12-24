import test from 'node:test';
import assert from 'node:assert/strict';
import {recordCollectionRun} from './collection-monitor.mjs';

test('collection records are market-isolated, bounded and keep the last failure after recovery',async()=>{
  const entries=new Map(),store={read:async key=>entries.get(key),write:async(key,value)=>entries.set(key,value)},logs=[];
  const output={log:value=>logs.push(JSON.parse(value)),warn:()=>assert.fail('unexpected storage failure')};
  const start=Date.parse('2026-10-26T00:00:00Z');
  for(let n=0;n<65;n++)await recordCollectionRun(store,'pve',{startedAt:start+n*60000,completedAt:start+n*60000+1000,
    status:n===3?'failed':n===5?'unchanged':'updated',sourceFetchedAt:new Date(start).toISOString(),
    failure:n===3?{stage:'fetch',errorType:'connection',endpoint:'items',attempt:2,raw:'secret',message:'secret'}:null},output);
  await recordCollectionRun(store,'regular',{startedAt:start,completedAt:start+50,status:'updated'},output);
  const saved=entries.get('collection-status/pve.json');
  assert.equal(saved.runs,65);assert.equal(saved.successes,64);assert.equal(saved.failures,1);
  assert.equal(saved.consecutiveFailures,0);assert.equal(saved.recent.length,60);assert.equal(saved.lastFailure.startedAt,start+180000);
  assert.equal(saved.recent[0].status,'unchanged');assert.equal(saved.recent.at(-1).elapsedMs,1000);
  assert.equal(entries.get('collection-status/regular.json').runs,1);assert(!entries.has('collection-status/pvp-season.json'));
  assert(!JSON.stringify([logs,...entries.values()]).includes('secret'));
});

test('bad diagnostic strings cannot leak and a failed diagnostics write does not fail collection',async()=>{
  const logs=[],warnings=[],output={log:value=>logs.push(value),warn:value=>warnings.push(value)};
  await recordCollectionRun({read:async()=>null,write:async()=>{throw Error('private disk path');}},'pve',
    {status:'failed',failure:{stage:'private-stage',errorType:'private-message',endpoint:'https://host/private-token',httpStatus:900}},output);
  assert.equal(warnings.length,1);assert.equal(JSON.parse(logs[0]).failure.stage,'coordination');
  assert(!JSON.stringify([...logs,...warnings]).includes('private'));
  await recordCollectionRun({},'invalid',{status:'updated'},output);
  await recordCollectionRun({},'pve',{status:'cooldown'},output);assert.equal(logs.length,1);
});
