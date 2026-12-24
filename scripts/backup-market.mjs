import {mkdir,readdir,lstat,readFile,writeFile,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {quoteDayIndex} from '../app/quote-history.mjs';
const markets=['pve','regular','pvp-season'];
async function isDirectory(path){try{const info=await lstat(path);if(info.isSymbolicLink())throw new Error('Backup refuses symbolic links');return info.isDirectory();}catch(error){if(error.code==='ENOENT')return false;throw error;}}
export async function copyMarketBackup(source,target,{now=Date.now(),beforeCopy}={}){
  source=resolve(source);target=resolve(target);
  if(!await isDirectory(source))throw new Error('Market data directory is missing');
  await mkdir(target,{mode:0o700});let copied=0;
  for(const kind of ['ledger','quote-history']){
    const base=join(source,kind);if(!await isDirectory(base))continue;
    for(const market of markets){
      const directory=join(base,market);if(!await isDirectory(directory))continue;
      const destination=join(target,kind,market);await mkdir(destination,{recursive:true,mode:0o700});const days={};
      for(const name of (await readdir(directory)).sort()){
        if(!/^\d{4}-\d{2}-\d{2}\.json$/.test(name))continue;
        const path=join(directory,name),date=name.slice(0,10),start=Date.parse(date+'T00:00:00Z');
        const expired=Number.isFinite(start)&&new Date(start).toISOString().slice(0,10)===date&&start+86400000<=now-30*86400000;
        let content;
        try{await beforeCopy?.(kind,market,name);const info=await lstat(path);if(info.isSymbolicLink())throw new Error('Backup refuses symbolic links');if(!info.isFile())continue;
          // Atomic replacement captures one complete published day, including today.
          content=await readFile(path,'utf8');
        }catch(error){if(error.code==='ENOENT'&&expired)continue;throw error;}
        const value=JSON.parse(content);
        if(kind==='quote-history'){
          const index=quoteDayIndex(value,market,name.slice(0,10));if(!index)throw new Error('Invalid quote day in backup');days[name.slice(0,10)]=index;
        }
        await writeFile(join(destination,name),content,{mode:0o600,flag:'wx'});copied++;
      }
      if(kind==='quote-history')await writeFile(join(destination,'index.json'),JSON.stringify({version:1,market,days}),{mode:0o600,flag:'wx'});
    }
  }
  return {copied};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(await realpath(resolve(process.argv[1]))).href){
  const [source,target]=process.argv.slice(2);if(!source||!target)throw new Error('Supply market data directory and new snapshot directory');await copyMarketBackup(source,target);
}
