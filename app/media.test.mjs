import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installImageRecovery,preserveImages} from './media.mjs';
import {createImageHandler} from './image-cache.mjs';

const artwork=readFileSync(new URL('../public/fence.webp',import.meta.url));
const primary='/media/v1/example.webp',fallback='/media/v1/example-icon.webp';
function environment(){
  const surface=()=>({listeners:new Map(),addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);},
    removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);},emit(type,target){for(const fn of this.listeners.get(type)||[])fn({target});}});
  const root={...surface(),hidden:false,images:[],querySelectorAll(){return this.images;}},browser={...surface(),navigator:{onLine:true}};
  const requests=[],inflight=new Set();
  function image(path=primary,backup=''){
    const attributes=new Map([['src',path],['class','item-art'],['alt','物品']]);
    const img={tagName:'IMG',dataset:{imageKey:path,...(backup?{fallback:backup}:{})},style:{opacity:''},title:'',naturalWidth:0,complete:false,isConnected:true,
      getAttribute:key=>attributes.get(key)??null,hasAttribute:key=>attributes.has(key),setAttribute:(key,value)=>attributes.set(key,value),
      removeAttribute(key){attributes.delete(key);if(key==='title')this.title='';},
      get src(){return attributes.get('src');},set src(value){attributes.set('src',value);this.complete=false;requests.push({url:value,at:Date.now()});
        const work=Promise.resolve().then(()=>this.request?.(value)).then(ok=>{this.complete=true;this.naturalWidth=ok?64:0;root.emit(ok?'load':'error',this);}).finally(()=>inflight.delete(work));inflight.add(work);}};
    root.images.push(img);return img;
  }
  const settle=async()=>{while(inflight.size)await Promise.all([...inflight]);};
  return {root,browser,image,requests,settle};
}
const store=()=>({read:async()=>null,write:async()=>{}});
function throughProxy(handler){return async path=>(await handler({method:'GET',headers:{}},new URL(path,'http://image.test'))).ok;}

test('a transient image failure recovers after the real proxy cooldown, without a page reload',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),img=env.image();let calls=0;
  const handler=createImageHandler(store(),{fetchImage:async()=>{if(++calls===1)throw new Error('temporary');return new Response(artwork,{headers:{'Content-Type':'image/webp'}});}});
  const stop=installImageRecovery(env.root,{window:env.browser});t.after(stop);img.request=throughProxy(handler);
  img.src=primary;await env.settle();assert.equal(img.naturalWidth,0);
  t.mock.timers.tick(2500);await env.settle();assert.equal(env.requests.length,1);assert.equal(calls,1);
  t.mock.timers.tick(13500);await env.settle();assert.equal(img.naturalWidth,64);assert.equal(calls,2);
  assert.equal(env.requests[1].at-env.requests[0].at,16000);
  assert.equal(img.style.opacity,'');assert.equal(img.title,'');
});

test('fallback displays immediately, while failure of both images can still recover the primary',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),img=env.image(primary,fallback);let online=false;
  const handler=createImageHandler(store(),{fetchImage:async()=>{if(!online)throw new Error('temporary');return new Response(artwork,{headers:{'Content-Type':'image/webp'}});}});
  const stop=installImageRecovery(env.root,{window:env.browser});t.after(stop);img.request=throughProxy(handler);
  img.src=primary;await env.settle();assert.deepEqual(env.requests.map(r=>r.url),[primary,fallback]);
  online=true;t.mock.timers.tick(16000);await env.settle();assert.equal(img.naturalWidth,64);assert.equal(img.src,primary);
  const backupOnly=env.image('/media/v1/missing.webp',fallback);backupOnly.request=async path=>path===fallback;
  backupOnly.src='/media/v1/missing.webp';await env.settle();assert.equal(backupOnly.src,fallback);assert.equal(backupOnly.naturalWidth,64);
  const count=env.requests.length;t.mock.timers.tick(120000);await env.settle();assert.equal(env.requests.length,count);
});

test('permanent failures stop retrying, then an online event can recover and clear the failure presentation',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),img=env.image();let online=false;img.request=async()=>online;
  const stop=installImageRecovery(env.root,{window:env.browser});t.after(stop);
  img.src=primary;await env.settle();
  for(const delay of [16000,32000,60000]){t.mock.timers.tick(delay);await env.settle();}
  assert.equal(env.requests.length,4);assert.equal(img.style.opacity,'.15');assert.equal(img.title,'图片暂不可用');
  t.mock.timers.tick(120000);await env.settle();assert.equal(env.requests.length,4);
  online=true;img.dataset.retried='true';env.browser.emit('online');t.mock.timers.tick(0);await env.settle();
  assert.equal(img.naturalWidth,64);assert.equal(img.style.opacity,'');assert.equal(img.title,'');assert.equal(img.dataset.retried,undefined);
});

test('hidden and detached images do not retry; returning to the page resumes after cooldown',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),visible=env.image(),detached=env.image('/media/v1/removed.webp');let online=false;
  for(const img of [visible,detached])img.request=async()=>online;
  const stop=installImageRecovery(env.root,{window:env.browser});t.after(stop);
  visible.src=primary;detached.src=detached.src;await env.settle();
  env.root.hidden=true;detached.isConnected=false;t.mock.timers.tick(16000);await env.settle();assert.equal(env.requests.length,2);
  online=true;env.root.hidden=false;env.root.emit('visibilitychange');t.mock.timers.tick(0);await env.settle();
  assert.equal(visible.naturalWidth,64);assert.equal(detached.naturalWidth,0);assert.equal(env.requests.length,3);
});

test('card reconciliation preserves the pending image recovery instead of freezing a failed image',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),old=env.image();let online=false;old.request=async()=>online;
  const stop=installImageRecovery(env.root,{window:env.browser});t.after(stop);
  old.src=primary;await env.settle();
  const nextImage=env.image(),next={images:[nextImage],querySelectorAll(){return this.images;}};
  nextImage.setAttribute('alt','更新后的物品');nextImage.replaceWith=img=>{next.images=[img];env.root.images=[img];};
  preserveImages({querySelectorAll:()=>[old]},next);
  assert.equal(next.images[0],old);assert.equal(old.getAttribute('alt'),'更新后的物品');
  online=true;t.mock.timers.tick(16000);await env.settle();assert.equal(old.naturalWidth,64);assert.equal(env.requests.length,2);
});

test('offline images wait for reconnection and a disposed controller sends no further requests',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const env=environment(),img=env.image();img.request=async()=>env.browser.navigator.onLine;
  env.browser.navigator.onLine=false;const stop=installImageRecovery(env.root,{window:env.browser});
  img.src=primary;await env.settle();t.mock.timers.tick(16000);await env.settle();assert.equal(env.requests.length,1);
  env.browser.navigator.onLine=true;env.browser.emit('online');stop();t.mock.timers.tick(100000);await env.settle();assert.equal(env.requests.length,1);
  assert.ok([...env.root.listeners.values(),...env.browser.listeners.values()].every(set=>set.size===0));
});
