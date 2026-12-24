import {createHash} from 'node:crypto';
const WEEK=7*86400000,MAX_BYTES=2*1024*1024;
const route=/^\/media\/v1\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,160}\.(?:webp|png|jpe?g))$/;
export function imageMimeType(body){
  if(body.length>=12&&body.toString('ascii',0,4)==='RIFF'&&body.toString('ascii',8,12)==='WEBP')return 'image/webp';
  if(body.length>=8&&body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(body.length>=3&&body[0]===255&&body[1]===216&&body[2]===255)return 'image/jpeg';
  return null;
}
function until(promise,signal){
  if(signal.aborted){Promise.resolve(promise).catch(()=>{});return Promise.reject(signal.reason);}
  return new Promise((resolve,reject)=>{
    const abort=()=>{cleanup();reject(signal.reason);},cleanup=()=>signal.removeEventListener('abort',abort);
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});
  });
}
export function createImageHandler(store,{fetchImage=fetch,now=Date.now,maxMemory=24*1024*1024,timeoutMs=15000}={}){
  const memory=new Map(),pending=new Map(),diskLoads=new Map(),failures=new Map(),waiting=[];let memorySize=0,active=0;
  async function acquire(signal){
    signal.throwIfAborted();
    if(active<8){active++;return;}
    if(waiting.length>=256)throw new Error('Image queue full');
    await new Promise((resolve,reject)=>{
      const waiter={grant:()=>{signal.removeEventListener('abort',abort);resolve();}};
      const abort=()=>{const index=waiting.indexOf(waiter);if(index>=0)waiting.splice(index,1);reject(signal.reason);};
      signal.addEventListener('abort',abort,{once:true});waiting.push(waiter);
    });
  }
  function release(){const next=waiting.shift();if(next)next.grant();else active--;}
  const remember=(name,entry)=>{
    if(memory.has(name))memorySize-=memory.get(name).body.length;
    const {data,...metadata}=entry,value={...metadata,body:Buffer.from(data,'base64')};
    memory.delete(name);memory.set(name,value);memorySize+=value.body.length;
    while(memorySize>maxMemory&&memory.size>1){const key=memory.keys().next().value;memorySize-=memory.get(key).body.length;memory.delete(key);}
    return value;
  };
  async function refresh(name,consumerSignal){
    consumerSignal?.throwIfAborted();
    if(pending.get(name)?.controller.signal.aborted)pending.delete(name);
    if(pending.has(name))return consume(pending.get(name),consumerSignal);
    if((failures.get(name)||0)>now())throw new Error('Image retry is cooling down');
    const controller=new AbortController(),record={controller,consumers:0,background:!consumerSignal};
    const timer=setTimeout(()=>controller.abort(new DOMException('Image deadline exceeded','TimeoutError')),timeoutMs);
    const signal=controller.signal,unpin=store.pin?.('media/'+name+'.json');
    const task=(async()=>{
      await acquire(signal);
      let response;
      try{
      signal.throwIfAborted();
      response=await until(fetchImage('https://assets.tarkov.dev/'+name,{redirect:'error',signal}),signal);
      if(!response.ok)throw new Error('Image unavailable');
      const declared=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if(!['image/webp','image/png','image/jpeg','application/octet-stream','binary/octet-stream'].includes(declared)||Number(response.headers.get('content-length'))>MAX_BYTES)throw new Error('Invalid image');
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{for(;;){const {done,value}=await until(reader.read(),signal);if(done)break;size+=value.length;if(size>MAX_BYTES)throw new Error('Image too large');chunks.push(value);}}
      finally{reader.cancel().catch(()=>{});}
      const body=Buffer.concat(chunks),type=imageMimeType(body);if(!type)throw new Error('Invalid image contents');
      const entry={at:now(),type,data:body.toString('base64'),etag:'"img-'+createHash('sha256').update(body).digest('hex').slice(0,24)+'"'};
      try{await until(store.write('media/'+name+'.json',entry),signal);}
      catch{
        try{signal.throwIfAborted();await until(store.write('media/'+name+'.json',entry),signal);}
        catch{console.warn(JSON.stringify({event:'image_persistence_failed'}));}
      }
      failures.delete(name);return remember(name,entry);
      }finally{
        controller.abort();
        if(response?.body&&!response.body.locked)response.body.cancel().catch(()=>{});
        release();
      }
    })().catch(error=>{if(error?.name!=='AbortError'){failures.set(name,now()+15000);while(failures.size>512)failures.delete(failures.keys().next().value);}throw error;}).finally(()=>{clearTimeout(timer);unpin?.();if(pending.get(name)===record)pending.delete(name);});
    record.task=task;pending.set(name,record);return consume(record,consumerSignal);
  }
  async function consume(record,signal){
    if(!signal){record.background=true;return record.task;}
    record.consumers++;
    try{return await until(record.task,signal);}
    finally{
      record.consumers--;
      if(!record.consumers&&!record.background){record.controller.abort();}
    }
  }
  return async(req,url,context={})=>{
    if(!url.pathname.startsWith('/media/'))return null;
    const match=url.pathname.match(route);
    if(!match||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404});
    const deadline=new AbortController(),timer=setTimeout(()=>deadline.abort(new DOMException('Image deadline exceeded','TimeoutError')),timeoutMs);
    const signal=context.signal?AbortSignal.any([context.signal,deadline.signal]):deadline.signal;
    const name=match[1];let entry=memory.get(name);
    try{
      if(entry){memory.delete(name);memory.set(name,entry);}
      else{
        if(!diskLoads.has(name))diskLoads.set(name,(async()=>{
          const disk=await store.read('media/'+name+'.json').catch(()=>null);
          if(disk?.data&&disk.etag&&Number.isFinite(disk.at)&&disk.data.length<=Math.ceil(MAX_BYTES/3)*4){
            const type=imageMimeType(Buffer.from(disk.data,'base64'));
            if(type)return remember(name,{...disk,type});
          }
          return null;
        })().finally(()=>diskLoads.delete(name)));
        entry=await until(diskLoads.get(name),signal);
      }
      if(!entry)entry=await refresh(name,signal);
      else if(now()-entry.at>WEEK)refresh(name).catch(()=>{});
      const headers={'Content-Type':entry.type,'Content-Length':String(entry.body.length),'Cache-Control':'public, max-age=2592000, stale-while-revalidate=31536000, stale-if-error=31536000','ETag':entry.etag};
      if((req.headers['if-none-match']||'').split(',').some(tag=>tag.trim()==='*'||tag.trim().replace(/^W\//,'')===entry.etag))return new Response(null,{status:304,headers});
      return new Response(req.method==='HEAD'?null:entry.body,{headers});
    }catch{return new Response(null,{status:502,headers:{'Cache-Control':'no-store','Retry-After':'15'}});}finally{clearTimeout(timer);}
  };
}
