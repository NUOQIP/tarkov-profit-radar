import { readFile,writeFile,mkdir,rename,unlink } from 'node:fs/promises';
import { dirname,resolve,relative,isAbsolute } from 'node:path';

export function localStore(directory) {
  const queues=new Map(),pins=new Map(),root=resolve(directory);
  const pathFor=key=>{const path=resolve(root,key),rel=relative(root,path);if(!rel||rel.startsWith('..')||isAbsolute(rel))throw new Error('Invalid store key');return path;};
  async function queued(key,work){
    const path=pathFor(key),previous=queues.get(path)||Promise.resolve(),next=previous.catch(()=>{}).then(()=>work(path));
    queues.set(path,next);try{return await next;}finally{if(queues.get(path)===next)queues.delete(path);}
  }
  async function writeAtomic(path,value){
    await mkdir(dirname(path),{recursive:true});
    const temp=path+'.'+crypto.randomUUID()+'.tmp';
    try{await writeFile(temp,JSON.stringify(value));await rename(temp,path);}
    finally{await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  }
  const store={
    namespace:root,
    pin(key){const path=pathFor(key);pins.set(path,(pins.get(path)||0)+1);let released=false;return ()=>{if(released)return;released=true;const n=pins.get(path)-1;if(n)pins.set(path,n);else pins.delete(path);};},
    async read(key){try{return JSON.parse(await readFile(pathFor(key),'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}},
    write(key,value){return queued(key,path=>writeAtomic(path,value));},
    delete(key){return queued(key,async path=>{try{await unlink(path);}catch(error){if(error.code!=='ENOENT')throw error;}});},
    // Maintenance predicates execute in the same queue as writes and updates.
    deleteIf(key,predicate){return queued(key,async path=>{if(pins.has(path)||!await predicate(path)||pins.has(path))return false;try{await unlink(path);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}});},
    update(key,change){return queued(key,async path=>{const value=await change(await store.read(key));if(value!==null)await writeAtomic(path,value);});}
  };
  return store;
}

