import {quoteDayIndex} from './quote-history.mjs';
import {lstat,readdir,open,readFile} from 'node:fs/promises';
import {resolve,relative,join,dirname,isAbsolute} from 'node:path';
const DAY=86400000,MARKETS=['pve','regular','pvp-season'],runs=new WeakMap();
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const dateEnd=name=>{if(!/^\d{4}-\d{2}-\d{2}\.json$/.test(name))return NaN;const text=name.slice(0,10),at=Date.parse(text+'T00:00:00Z');return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===text?at+DAY:NaN;};
async function safe(root,path,directory=false){
  const rel=relative(root,path);if(rel.startsWith('..')||isAbsolute(rel))return null;
  let cursor=root;
  for(const part of ['',...relative(root,dirname(path)).split(/[\\/]/).filter(Boolean)]){
    if(part)cursor=join(cursor,part);
    const info=await lstat(cursor);if(info.isSymbolicLink()||!info.isDirectory())return null;
  }
  const info=await lstat(path);return info.isSymbolicLink()||(directory?!info.isDirectory():!info.isFile())?null:info;
}
// Scan only known market caches. Accounts, comments, admin and backups are never traversed.
export function maintainStorage(store,options={}){
  const prior=runs.get(store)||Promise.resolve(),next=prior.catch(()=>{}).then(()=>maintain(store,options));
  runs.set(store,next);return next.finally(()=>{if(runs.get(store)===next)runs.delete(store);});
}
async function maintain(store,{now=Date.now(),mediaBudget=512*1024*1024,beforeDelete}={}){
  const result={deleted:0,bytes:0,mediaBytes:0};
  if(!store.namespace||!store.deleteIf)return result;
  const root=resolve(store.namespace),cutoff=now-30*DAY,media=[];
  async function remove(file){
    await beforeDelete?.(file.key);
    const deleted=await store.deleteIf(file.key,async path=>{try{const current=await safe(root,path);return current&&same(file.info,current);}catch(error){if(error.code==='ENOENT')return false;throw error;}});
    if(deleted){result.deleted++;result.bytes+=file.info.size;}return deleted;
  }
  async function scan(key,kind){
    const directory=join(root,key);let names;
    try{if(!await safe(root,directory,true))return;names=await readdir(directory);}catch(error){if(error.code==='ENOENT')return;throw error;}
    for(const name of names){
      const path=join(directory,name);let info;
      try{info=await safe(root,path);}catch(error){if(error.code==='ENOENT')continue;throw error;}if(!info)continue;
      const file={key:key+'/'+name,info};
      if(name.endsWith('.tmp')){if(info.mtimeMs<now-DAY)await remove(file);continue;}
      if(kind==='temp'||!name.endsWith('.json'))continue;
      if(kind==='day'){if(dateEnd(name)<=cutoff)await remove(file);}
      else if(kind==='history'){
        // mtime alone cannot expire an archive containing recent observations.
        if(info.mtimeMs>=cutoff)continue;
        let value;try{value=JSON.parse(await readFile(path,'utf8'));}catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)continue;throw error;}
        if(!Number.isFinite(value.at)||value.at>=cutoff||!Array.isArray(value.points))continue;
        if(value.points.some(p=>!Number.isFinite(p?.timestamp)||p.timestamp>=cutoff))continue;
        await remove(file);
      }else{
        // Metadata is written before data. Read a bounded prefix, never the base64 body.
        let handle,at;
        try{handle=await open(path,'r');const buffer=Buffer.alloc(512);const {bytesRead}=await handle.read(buffer,0,512,0);const match=buffer.toString('utf8',0,bytesRead).match(/^\s*\{\s*"at"\s*:\s*(\d+(?:\.\d+)?)/);at=match?Number(match[1]):null;}
        catch(error){if(error.code==='ENOENT')continue;throw error;}finally{await handle?.close();}
        file.at=Number.isFinite(at)?at:info.mtimeMs;
        if(file.at<cutoff){if(!await remove(file))media.push(file);}else media.push(file);
      }
    }
  }
  for(const kind of ['quote-history','ledger','history'])for(const market of MARKETS)await scan(kind+'/'+market,kind==='history'?'history':'day');
  for(const market of MARKETS)await scan('source/'+market,'temp');
  for(const directory of ['snapshot','dashboard','signals','signal-scan','market-status','refresh-lease','publication-lease','history-lease','collection-status'])await scan(directory,'temp');
  await scan('media','media');
  let total=media.reduce((sum,file)=>sum+file.info.size,0);
  for(const file of media.sort((a,b)=>a.at-b.at||a.info.mtimeMs-b.info.mtimeMs)){if(total<=mediaBudget)break;if(await remove(file))total-=file.info.size;}
  result.mediaBytes=total;
  // Index changes are serialized with publishers; only fully expired dates are removed.
  for(const market of MARKETS){
    const key='quote-history/'+market+'/index.json';
    try{if(!await safe(root,join(root,key)))continue;}catch(error){if(error.code==='ENOENT')continue;throw error;}
    await store.update(key,index=>{if(!index?.days)return null;let changed=false;for(const date of Object.keys(index.days))if(dateEnd(date+'.json')<=cutoff){delete index.days[date];changed=true;}return changed?index:null;});
  }
  return result;
}

export async function reconcileQuoteHistory(store){
  if(!store.namespace)return {recovered:0,invalid:0};
  const root=resolve(store.namespace),quoteRoot=join(root,'quote-history');let recovered=0,invalid=0;
  for(const directory of [root,quoteRoot]){try{const info=await lstat(directory);if(info.isSymbolicLink()||!info.isDirectory())return {recovered,invalid};}catch(error){if(error.code==='ENOENT')return {recovered,invalid};throw error;}}
  for(const market of MARKETS){
    const directory=join(quoteRoot,market);let names;
    try{const info=await lstat(directory);if(info.isSymbolicLink()||!info.isDirectory())continue;names=await readdir(directory);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    const days={};
    for(const name of names.sort()){
      const date=name.slice(0,-5);if(name!==date+'.json'||!Number.isFinite(dateEnd(name)))continue;
      const info=await lstat(join(directory,name));if(!info.isFile()||info.isSymbolicLink())continue;
      let day;try{day=await store.read('quote-history/'+market+'/'+name);}catch(error){if(error instanceof SyntaxError){invalid++;continue;}if(error.code==='ENOENT')continue;throw error;}
      const index=quoteDayIndex(day,market,date);if(index){days[date]=index;recovered++;}else invalid++;
    }
    await store.write('quote-history/'+market+'/'+'index.json',{version:1,market,days});
  }
  return {recovered,invalid};
}
