import { dirname,join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refreshMarket,collectMarketHistory,configureCollection,dashboard,DEFAULT_PRICE_INTERVAL_MS } from './data-service.mjs';
import { MARKETS } from './model.mjs';
import { localStore } from './local-store.mjs';
import {maintainStorage,reconcileQuoteHistory} from './storage-maintenance.mjs';
import { createRadarServer } from './http-server.mjs';
import { checkSptUpstream } from './spt-upstream.mjs';
import { createAdminHandler } from './admin-service.mjs';
import { createImageHandler } from './image-cache.mjs';
import { createCommentsStore } from './comments-store.mjs';
import { createCommentsHandler } from './comments-service.mjs';
import { createAccountsStore } from './accounts-store.mjs';
import { createAccountsHandler } from './accounts-service.mjs';
import { createMailService } from './mail-service.mjs';
import { clientAssets } from './client-assets.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=join(here,'..');
const dataDir=resolve(process.env.DATA_DIR||join(root,'.cache','v2')),store=localStore(dataDir);
configureCollection(store,{priceIntervalMs:process.env.PRICE_REFRESH_MS??DEFAULT_PRICE_INTERVAL_MS});
const files=new Map([
  ['/',[join(here,'index.html'),'text/html']],
  ['/admin',[join(here,'admin.html'),'text/html']],
  ['/admin/',[join(here,'admin.html'),'text/html']],
  ['/admin/admin.js',[join(here,'admin.js'),'text/javascript']],
  ['/admin/admin.css',[join(here,'admin.css'),'text/css']],
  ['/radar.js',[join(here,'app.js'),'text/javascript']],
  ['/radar.css',[join(here,'style.css'),'text/css']],
  ['/terminal.css',[join(here,'terminal.css'),'text/css']],
  ['/archive.css',[join(here,'archive.css'),'text/css']],
  ['/archive-crafts.css',[join(here,'archive-crafts.css'),'text/css']],
  ['/archive-details.css',[join(here,'archive-details.css'),'text/css']],
  ['/workshop-field.svg',[join(root,'public','workshop-field.svg'),'image/svg+xml']],
  ['/ui-motion.mjs',[join(here,'ui-motion.mjs'),'text/javascript']],
  ['/community.css',[join(here,'community.css'),'text/css']],
  ['/engine.js',[join(here,'model.mjs'),'text/javascript']],
  ['/update-window.js',[join(here,'update-window.mjs'),'text/javascript']],
  ['/quicklook.js',[join(here,'quicklook.mjs'),'text/javascript']],
  ['/navigation.mjs',[join(here,'navigation.mjs'),'text/javascript']],
  ['/loot-priority.mjs',[join(here,'loot-priority.mjs'),'text/javascript']],
  ['/spt-rarity.mjs',[join(here,'spt-rarity.mjs'),'text/javascript']],
  ['/media.mjs',[join(here,'media.mjs'),'text/javascript']],
  ['/comments-ui.js',[join(here,'comments-ui.mjs'),'text/javascript']],
  ['/accounts-ui.js',[join(here,'accounts-ui.mjs'),'text/javascript']],
  ['/account-sync.mjs',[join(here,'account-sync.mjs'),'text/javascript']],
  ['/dashboard-client.mjs',[join(here,'dashboard-client.mjs'),'text/javascript']],
  ['/row-cache.mjs',[join(here,'row-cache.mjs'),'text/javascript']],
  ['/item-search.mjs',[join(here,'item-search.mjs'),'text/javascript']],
  ['/pinyin-pro.mjs',[join(here,'pinyin-pro.mjs'),'text/javascript']],
  ['/accounts.css',[join(here,'accounts.css'),'text/css']],
  ['/fence.webp',[join(root,'public','fence.webp'),'image/webp']],
  ['/favicon.svg',[join(root,'public','favicon.svg'),'image/svg+xml']]
]);
const comments=createCommentsStore(join(dataDir,'community','comments.sqlite'));
const accounts=createAccountsStore(join(dataDir,'community','accounts.sqlite'));
const mail=createMailService(join(dataDir,'admin','mail.json'));
const accountHandler=createAccountsHandler(accounts,mail);
const commentsHandler=createCommentsHandler(comments,{requireUser:accountHandler.requireUser,findItem:async(id,market)=>(await dashboard(store,market)).snapshot.items[id]});
const imageHandler=createImageHandler(store);
const adminHandler=createAdminHandler(store,{credentialFile:process.env.ADMIN_CREDENTIAL_FILE||join(dataDir,'admin','credentials.json'),origin:process.env.ADMIN_ORIGIN,comments,mail});
const port=Number(process.env.PORT||8787),host=process.env.HOST||'127.0.0.1';
const tunnelHost=process.env.RADAR_TUNNEL_HOST?.toLowerCase();
if(tunnelHost && (host!=='127.0.0.1'||!/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(tunnelHost)))throw new Error('Invalid loopback tunnel configuration');
const server=createRadarServer(store,process.env.CLIENT_BUNDLE==='0'?files:await clientAssets(root,files),{tunnelHost,trustLoopbackProxy:process.env.TRUST_PROXY==='loopback',adminHandler,accountHandler:accountHandler.handle,commentsHandler,imageHandler});
server.on('error',error=>{console.error(error.message);process.exitCode=1;if(process.env.RADAR_DESKTOP==='1')process.exit(1);});
let stopping=false;const priceTimers=new Map();
let maintenanceActive=false;
async function maintain(){
  if(stopping||maintenanceActive)return;
  maintenanceActive=true;const started=Date.now();
  try{const result=await maintainStorage(store);console.info(JSON.stringify({event:'storage_maintenance',elapsedMs:Date.now()-started,
    deleted:result.deleted,bytes:result.bytes,mediaBytes:result.mediaBytes}));}
  catch{console.warn(JSON.stringify({event:'storage_maintenance_failed'}));}
  finally{maintenanceActive=false;}
}
function schedulePrice(market,delay){
  if(stopping)return;
  const timer=setTimeout(async()=>{
    let retryAfterMs=DEFAULT_PRICE_INTERVAL_MS;
    try{
      const result=await refreshMarket(store,market);retryAfterMs=result.retryAfterMs||DEFAULT_PRICE_INTERVAL_MS;
      if(result.warning)console.warn(MARKETS[market]+': '+result.warning);
      if(!stopping&&result.dashboard)collectMarketHistory(store,market).catch(()=>console.warn(MARKETS[market]+': 历史扫描暂未完成'));
    }catch{console.warn(MARKETS[market]+': 行情刷新暂未完成');}
    schedulePrice(market,Math.max(1000,retryAfterMs));
  },delay);
  timer.unref();priceTimers.set(market,timer);
}
function checkSpt(){if(!stopping)checkSptUpstream(store).catch(error=>console.error('SPT check: '+error.message));}
const sptTimer=setInterval(checkSpt,3600000);sptTimer.unref();
const maintenanceTimer=setInterval(maintain,3600000);maintenanceTimer.unref();
function shutdown(){if(stopping)return;stopping=true;for(const timer of priceTimers.values())clearTimeout(timer);clearInterval(sptTimer);clearInterval(maintenanceTimer);server.close(()=>{accounts.close();comments.close();process.exit(0);});server.closeIdleConnections();setTimeout(()=>process.exit(0),5000).unref();}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
if(process.env.RADAR_DESKTOP==='1'){
  if(host!=='127.0.0.1')throw new Error('Desktop service requires loopback');
  const {createInterface}=await import('node:readline');
  const control=createInterface({input:process.stdin,terminal:false});
  control.on('line',line=>{if(line.trim()==='stop')shutdown();});
  control.on('close',shutdown);
  const {installMarketSeed}=await import('./offline-seed.mjs');
  try{await installMarketSeed(store,join(root,'seed'));}
  catch{console.warn(JSON.stringify({event:'market_seed_unavailable'}));}
}
// Recovery precedes all HTTP reads and collectors, because reads may migrate an old dashboard.
try{const result=await reconcileQuoteHistory(store);console.info(JSON.stringify({event:'quote_index_recovered',...result}));}
catch{console.warn(JSON.stringify({event:'quote_index_recovery_failed'}));}
if(!stopping)server.listen(port,host,()=>{
  console.log('http://'+host+':'+port);Object.keys(MARKETS).forEach((market,index)=>schedulePrice(market,index*1000));checkSpt();maintain();
});
