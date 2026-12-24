const filename=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,160}\.(?:webp|png|jpe?g)$/;
export function mediaUrl(value){
  try{
    const url=new URL(value);
    if(url.origin!=='https://assets.tarkov.dev'||url.search||url.hash||url.username||url.password)return '';
    const name=url.pathname.slice(1);
    return filename.test(name)?'/media/v1/'+name:'';
  }catch{return '';}
}
// The image proxy cools a failed URL for 15 seconds. Wait beyond that window
// before retrying, and keep recovery on the IMG that card updates preserve.
export function installImageRecovery(root=document,{window:browser=globalThis.window,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}){
  const states=new WeakMap(),pending=new Set(),delays=[16000,32000,60000];
  const paused=()=>root.hidden||browser?.navigator?.onLine===false;
  function cancel(img,state){
    if(state.timer!==null)clearTimer(state.timer);
    state.timer=null;pending.delete(img);
  }
  function schedule(img,state){
    if(state.timer!==null||!state.failed||!img.isConnected||paused())return;
    if(state.attempts>=delays.length){img.style.opacity='.15';img.title='图片暂不可用';return;}
    pending.add(img);
    state.timer=setTimer(()=>{
      state.timer=null;pending.delete(img);
      if(!img.isConnected||paused()||!state.failed)return;
      state.attempts++;
      img.src=state.primary;
    },Math.max(0,state.due-now()));
  }
  function onError(event){
    const img=event.target;if(img?.tagName!=='IMG')return;
    let state=states.get(img);
    if(!state){state={primary:img.dataset.imageKey||img.getAttribute('src'),attempts:0,timer:null,failed:false};states.set(img,state);}
    cancel(img,state);state.failed=true;state.lastFailure=now();
    const fallback=img.dataset.fallback;
    if(fallback&&fallback!==img.getAttribute('src')){img.src=fallback;return;}
    state.due=now()+(delays[state.attempts]??delays.at(-1));
    schedule(img,state);
  }
  function onLoad(event){
    const img=event.target;if(img?.tagName!=='IMG'||!img.naturalWidth)return;
    const state=states.get(img);if(state)cancel(img,state);
    states.delete(img);delete img.dataset.retried;
    img.style.opacity='';if(img.title==='图片暂不可用')img.removeAttribute('title');
  }
  function resume(){
    if(paused())return;
    for(const img of root.querySelectorAll('img')){
      const state=states.get(img);if(!state?.failed)continue;
      state.attempts=0;state.due=Math.max(now(),state.lastFailure+delays[0]);schedule(img,state);
    }
  }
  root.addEventListener('error',onError,true);root.addEventListener('load',onLoad,true);
  root.addEventListener('visibilitychange',resume);browser?.addEventListener('online',resume);
  return ()=>{
    root.removeEventListener('error',onError,true);root.removeEventListener('load',onLoad,true);
    root.removeEventListener('visibilitychange',resume);browser?.removeEventListener('online',resume);
    for(const img of pending)cancel(img,states.get(img));
  };
}
export function preserveImages(previous,next){
  const pictures=new Map();
  for(const img of previous.querySelectorAll('img')){
    const key=img.dataset.imageKey||img.getAttribute('src');
    if(!pictures.has(key))pictures.set(key,[]);
    pictures.get(key).push(img);
  }
  for(const img of next.querySelectorAll('img')){
    const key=img.dataset.imageKey||img.getAttribute('src'),old=pictures.get(key)?.shift();
    if(!old)continue;
    for(const name of ['class','alt','loading','decoding']){
      if(img.hasAttribute(name))old.setAttribute(name,img.getAttribute(name));
    }
    img.replaceWith(old);
  }
}
export function updateCardList(root,markup){
  const template=document.createElement('template');template.innerHTML=markup;
  const prior=new Map([...root.children].filter(e=>e.dataset.row).map(e=>[e.dataset.row,e]));
  const children=[...template.content.children].map(next=>{
    const old=prior.get(next.dataset.row);
    if(!old){next.dataset.markup=next.outerHTML;return next;}
    if(old.dataset.markup===next.outerHTML)return old;
    const raw=next.outerHTML;
    preserveImages(old,next);
    for(const {name} of [...old.attributes])if(!next.hasAttribute(name)&&name!=='data-markup')old.removeAttribute(name);
    for(const {name,value} of next.attributes)old.setAttribute(name,value);
    old.replaceChildren(...next.childNodes);old.dataset.markup=raw;
    return old;
  });
  reconcileChildren(root,children);
}
export function reconcileChildren(root,children){
  const keep=new Set(children);
  children.forEach((child,index)=>{if(root.children[index]!==child)root.insertBefore(child,root.children[index]||null);});
  for(const child of [...root.children])if(!keep.has(child))child.remove();
}
