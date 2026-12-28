import { MARKETS,CATEGORIES,applyEventMetadata,applyCategoryMetadata,collectLoot,collectCatalog,collectFlips,collectCrafts,collectAcquisitionRoutes,collectSellRecommendations,analyzeHistorySummary,normalizeProfile,resolveTradingProfile,tradingTraders,productionStations,traderMaxLevel,stationMaxLevel,profileTaskIds,hasFullProgress,isEventItem,matchesRunScope,SCAVENGING_CATEGORIES,DEFAULT_SCAVENGING_CATEGORIES,SCAVENGING_SELECTION_VERSION,migrateScavengingCategories,profitStability,isPriceOpportunity,lowOfferCount } from '/engine.js';
import {mediaUrl,installImageRecovery,preserveImages,updateCardList,reconcileChildren} from '/media.mjs';
import {commentThreadMarkup,mountComments} from '/comments-ui.js';
import {createAccountUI} from '/accounts-ui.js';
import { quicklookLayout,opportunityTone } from '/quicklook.js';
import { PAGES,VISIBLE_PAGES,RUN_VIEW_REVISION,normalizeRunDisplay,normalizeFlipSource,normalizeFlipSort,normalizeHideLowOffers,moduleForPage,resolvePage,migrateWorkspaceViews,supportsSurgeFilter,QUICKLOOK_PRESETS,activeRunTypes,toggleRunPreset } from '/navigation.mjs';
import { lootPriority,compareLootPriority,runValuationOptions,RUN_MIN_VALUE } from '/loot-priority.mjs';
import {createDashboardClient,createHistoryCache,createModelRecovery,createLedgerRecovery,withTimeout} from '/dashboard-client.mjs';
import {createRowCache} from '/row-cache.mjs';
import {createItemSearch} from './item-search.mjs';
import {MODEL_VERSION} from '/engine.js';
import {createInterfaceMotion,createRecommendationCarousel} from './ui-motion.mjs';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const motion=createInterfaceMotion();
const KEY='loot-radar-v2',params=new URLSearchParams(location.search);
const UI_REVISION=10;
// Presentation rollback leaves signal and recommendation selection unchanged.
const SELL_RECOMMENDATIONS_ENABLED=true;
const MARKET_POLL_MS=30000;
const SIGNAL_RECHECK_MS=30000;
const MARKET_STATUS_TIMEOUT_MS=10000;
// refreshMarket can join an existing collection for 2 minutes, plus delivery time.
const COLLECT_TIMEOUT_MS=150000;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>Number.isFinite(v)?(Math.sign(v)*Math.round(Math.abs(v))).toLocaleString('zh-CN'):'—';
const rub=v=>Number.isFinite(v)?'₽'+fmt(v):'—';
const sign=v=>Number.isFinite(v)?(v>=0?'+':'−')+fmt(Math.abs(v)):'—';
const percent=v=>Number.isFinite(v)?sign(v*100)+'%':'—';
const clock=v=>new Date(v).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const quoteTime=v=>Number.isFinite(Date.parse(v))?`<time datetime="${esc(v)}" title="${esc(clock(v))}">${esc(clock(v))}</time>`:'时间未知';
const ago=v=>{const n=(Date.now()-Date.parse(v))/60000;return !Number.isFinite(n)?'时间未知':n<60?Math.max(0,Math.floor(n))+'分钟前':n<1440?Math.floor(n/60)+'小时前':Math.floor(n/1440)+'天前';};
const duration=seconds=>seconds>=3600?`${Math.floor(seconds/3600)}时${Math.ceil(seconds%3600/60)||''}${seconds%3600?'分':''}`:Math.ceil(seconds/60)+'分';
const paths={
 list:'<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
 expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
 sliders:'<path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h2m4 0h10M9 3v6m4 0V3m0 6v6m4-6v6M6 15v6m4-6v6"/>',
 filter:'<path d="M3 4h18l-7 8v7l-4 2v-9Z"/>',star:'<path d="m12 3 2.8 5.6L21 9.5l-4.5 4.4 1 6.1-5.5-2.9L6.5 20l1-6.1L3 9.5l6.2-.9Z"/>',
 backpack:'<path d="M8 6V4a4 4 0 0 1 8 0v2M6 7h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><path d="M7 12h10v6H7Z"/>',
 exchange:'<path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4"/>',craft:'<path d="m14 5 5 5M3 21l7-7m2-10-2 2 8 8 3-3-3-3 1-3-4-2Z"/><path d="m5 3 4 4-2 3-4-4m7 6 10 10"/>',
 'arrow-down':'<path d="M12 4v16m-5-5 5 5 5-5"/>',chevron:'<path d="m9 5 7 7-7 7"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-11v1"/>',trend:'<path d="m3 17 6-6 4 4 8-10m-6 0h6v6"/>',
 eyeoff:'<path d="m3 3 18 18M10 10a3 3 0 0 0 4 4M9 5c5-2 10 2 13 7-1 2-2 3-3 4M6 6c-2 2-4 4-4 6 4 7 11 9 16 5"/>',
 copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',check:'<path d="m5 12 4 4L20 5"/>',box:'<path d="m12 3 9 5v10l-9 5-9-5V8Z M3 8l9 5 9-5M12 13v10"/>'
};
const solidIcons={
 crown:'<path d="m2 6 5 4 5-7 5 7 5-4-3 12H5Zm3 14h14v2H5Z"/>',
 'preset-keys':'<path fill-rule="evenodd" d="M8 3a7 7 0 1 0 6.3 10H18v3h3v-3h2V8h-8.7A7 7 0 0 0 8 3Zm0 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z"/>',
 'preset-mods':'<path d="M1 9h7l2-2h10v1h7V6h2v2h3v3H22l-2 2 2 6-3 1-3-7h-2l-1 5h-3l1-6H8l-5 4H1v-4l2-1Z"/><path d="M11 5h6v1h-6Z"/>',
 'preset-ammo':'<path d="M7 1 4 5v4h6V5ZM4 10h6v9H4Zm-1 10h8v3H3ZM17 5l-3 4v4h6V9Zm-3 9h6v5h-6Zm-1 6h8v3h-8Z"/>',
 refresh:'<path d="M4.2 7.5a9 9 0 0 1 14.16-1.86L20 4v7h-7l3.45-3.45a6.3 6.3 0 0 0-9.91 1.3ZM19.8 16.5a9 9 0 0 1-14.16 1.86L4 20v-7h7l-3.45 3.45a6.3 6.3 0 0 0 9.91-1.3Z"/>',
 'nav-loot':'<path fill-rule="evenodd" d="M8 2h8v4h2l3 4v10l-2 2H5l-2-2V10l3-4h2V2Zm2 2v2h4V4h-4ZM7 12v7h10v-7H7Zm2 2h6v3H9Z"/>',
 'nav-flips':'<path d="m16 1 7 6-7 6V9H3V5h13ZM8 11v4h13v4H8v4l-7-6Z"/>',
 'nav-crafts':Array.from({length:6},(_,n)=>`<path transform="rotate(${n*60} 12 12)" d="M6.06 1.86h7.86l3.9 6.78-1.38 2.4-4.02-6.72h-7.5Z"/>`).join(''),
 'nav-items':'<path d="M2 2h8v8H2Zm12 0h8v8h-8ZM2 14h8v8H2Zm12 0h8v8h-8Z"/>',
 'nav-profile':'<circle cx="12" cy="7" r="5"/><path d="M9 14h6l6 5v3H3v-3Z"/>'
};
const icon=(name,cls='')=>solidIcons[name]?`<svg class="solid-icon ${cls}" viewBox="0 0 ${name==='preset-mods'?32:24} 24" fill="currentColor" stroke="none" aria-hidden="true">${solidIcons[name]}</svg>`:`<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.box}</svg>`;
const loyaltyBadge=(level,trader)=>Number.isFinite(level)?level===traderMaxLevel(trader||{})?`<span class="loyalty-badge" role="img" aria-label="最高忠诚度" title="最高忠诚度">${icon('crown','loyalty-crown')}</span>`:`LL${level}`:'';
function icons(root=document){root.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));}
const image=(url,name='',className='',fallback='')=>mediaUrl(url)?`<img src="${esc(mediaUrl(url))}" data-image-key="${esc(mediaUrl(url))}" alt="${esc(name)}" class="${className}"${mediaUrl(fallback)&&fallback!==url?` data-fallback="${esc(mediaUrl(fallback))}"`:''} loading="lazy" decoding="async">`:'';
let saved={};try{saved=JSON.parse(localStorage.getItem(KEY)||localStorage.getItem('eft-radar-live-v1')||'{}');}catch{}
if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};
let savedNavigation={};try{savedNavigation=JSON.parse(localStorage.getItem(KEY+'-navigation')||'{}');}catch{}
if(!savedNavigation||typeof savedNavigation!=='object'||Array.isArray(savedNavigation))savedNavigation={};
const initialMarket=[params.get('market'),savedNavigation.market,saved.market].find(m=>Object.hasOwn(MARKETS,m))||'pve';
const safeIds=value=>Array.isArray(value)?value.filter(x=>/^[0-9a-f]{24}$/.test(x)):[];
function safeView(v={}){
  if(!v||typeof v!=='object')v={};
  const c=v.criteria||{},n=x=>Number.isFinite(Number(x))?Math.max(0,Math.min(1e10,Number(x))):0;
  const quicklookTypes=migrateScavengingCategories(v.quicklookTypes,v.quicklookTypesRevision);
  return {category:Object.hasOwn(CATEGORIES,v.category)?v.category:'all',filter:['short','favorites'].includes(v.filter)?v.filter:'all',
    search:typeof v.search==='string'?v.search.slice(0,200):'',
    includeEvents:v.includeEvents===true,
    ignoreFleaLevel:v.ignoreFleaLevel!==false,
    ...normalizeRunDisplay(v),flipSource:normalizeFlipSource(v.flipSource),flipSort:normalizeFlipSort(v.flipSort),hideLowOffers:normalizeHideLowOffers(v.hideLowOffers),station:typeof v.station==='string'?v.station:'all',
    quicklookPreset:Object.hasOwn(QUICKLOOK_PRESETS,v.quicklookPreset)?v.quicklookPreset:null,
    quicklookTypes,quicklookTypesRevision:SCAVENGING_SELECTION_VERSION,
    criteria:{minSlot:n(c.minSlot),minProfit:n(c.minProfit),budget:n(c.budget),maxHours:n(c.maxHours),onlyExecutable:c.onlyExecutable===true}};
}
const state={
 market:initialMarket,
 uiRevision:UI_REVISION,
 page:resolvePage(params.get('view'),{...saved,page:PAGES.includes(savedNavigation.page)?savedNavigation.page:saved.page},initialMarket),
 profiles:Object.fromEntries(Object.keys(MARKETS).map(k=>[k,normalizeProfile(saved.profiles?.[k])])),
 views:Object.fromEntries(Object.keys(MARKETS).map(k=>[k,safeView(saved.views?.[k])])),favorites:{},
 workspaceViews:Object.fromEntries(Object.keys(MARKETS).map(m=>[m,Object.fromEntries(Object.entries(migrateWorkspaceViews(saved,m)).map(([k,v])=>[k,safeView(v)]))])),
 density:'standard',
 theme:'dark'
};
state.search=typeof saved.search==='string'?saved.search.slice(0,200):state.workspaceViews[state.market][state.page].search;
for(const market of Object.keys(MARKETS)){
  state.favorites[market]=safeIds(saved.favorites?.[market]);
  for(const v of Object.values(state.workspaceViews[market]))Object.assign(v,{includeEvents:state.views[market].includeEvents});
}
function view(){return state.workspaceViews[state.market][state.page];}
function allViews(){return [state.views[state.market],...Object.values(state.workspaceViews[state.market])];}
function criteria(){return view().criteria||{};}
let profileComplete=false,animateNext=true;
function options(){return {...state.profiles[state.market],stack:'single',historyFullProgress:profileComplete,onlyExecutable:criteria().onlyExecutable===true,includeEvents:view().includeEvents===true,allowDelayedTrades:true};}
let account=null;
const recoverModel=createModelRecovery({modelVersion:MODEL_VERSION});
const dashboardClient=createDashboardClient({modelVersion:MODEL_VERSION,onModelMismatch:recoverModel});
const cachedRows=createRowCache({loot:collectLoot,catalog:collectCatalog,flips:collectFlips,crafts:collectCrafts},{ttl:SIGNAL_RECHECK_MS});
function saveGuest(){try{localStorage.setItem(KEY,JSON.stringify(state));}catch{toast('设备存储不可用，这次设置仅保留到页面关闭。');}}
function saveNavigation(){try{localStorage.setItem(KEY+'-navigation',JSON.stringify({market:state.market,page:state.page}));}catch{}}
function persist(){if(account)account.persist();else saveGuest();}
function accountSettings(){
  const clean=v=>({...safeView(v),search:'',quicklookPreset:null});
  return {version:1,profiles:Object.fromEntries(Object.entries(state.profiles).map(([m,p])=>[m,normalizeProfile({...p,edition:'',stationFuel:{},completedTasks:[...new Set(p.completedTasks)]})])),favorites:Object.fromEntries(Object.entries(state.favorites).map(([m,ids])=>[m,[...new Set(ids)]])),views:Object.fromEntries(Object.entries(state.views).map(([m,v])=>[m,clean(v)])),
    workspaceViews:Object.fromEntries(Object.entries(state.workspaceViews).map(([m,pages])=>[m,Object.fromEntries(Object.entries(pages).map(([p,v])=>[p,clean(v)]))])),theme:state.theme,density:state.density};
}
function applyAccountSettings(p){
  for(const m of Object.keys(MARKETS)){
    state.profiles[m]=normalizeProfile(p.profiles?.[m]);state.favorites[m]=safeIds(p.favorites?.[m]);state.views[m]=safeView(p.views?.[m]);
    state.workspaceViews[m]=Object.fromEntries(Object.entries(migrateWorkspaceViews(p,m)).map(([k,v])=>[k,safeView(v)]));
    for(const v of Object.values(state.workspaceViews[m]))v.includeEvents=state.views[m].includeEvents;
  }
  state.theme='dark';state.density='standard';
  syncControls();rebuild();render(true);
  if(data&&$('#settings').open)renderProfileInputs(state.profiles[state.market]);
  refreshOpenDetail();
}
function guestSettings(){try{return JSON.parse(localStorage.getItem(KEY)||'{}');}catch{return {};}}
let data=null,rows={loot:[],flips:[],crafts:[]},visible={loot:[],flips:[],crafts:[]},limit={loot:40,flips:30,crafts:30},sequence=0,busy=false;
const ledgerRecovery=createLedgerRecovery({isBusy:()=>busy||pollBusy||document.hidden,refresh:()=>refresh()});
let ledgerAbort,activeLedgerKey=null;
let historyBook={},ledger=null,signalCache=new Map(),itemSignalCache=new Map(),pendingDashboard=null,detailRow=null,chartDays=7,toastTimer;
let refreshAbort=null,pollAbort=null,pollTimer,pollBusy=false,pollFailures=0,receivedRevision=null;
let sellRecommendations=[],detailMode='sell',detailScroll={sell:0,buy:0};
let sellExpanded=true,sellViewPosition=null,sellReturnId=null,sellCarousel;
const displayedOrders=new Map();
let signalsLoading=false,signalsInfo={checked:0,total:0},detailSequence=0;
let catalogRows=[],catalogById=new Map(),detailTrail=[],routeIndex=new Map();
const screenScroll=Object.fromEntries(PAGES.map(p=>[p,{list:0,cloud:0}]));
const historyCache=createHistoryCache({load:(key,signal)=>{const split=key.indexOf(':');return api('history?id='+encodeURIComponent(key.slice(split+1)),key.slice(0,split),signal);}});
let lastReassessedAt=0,activeHistoryKey=null;
let quicklookPlan=null,quicklookKey='',quicklookPrices=new Map(),quicklookMarkup=new Map(),quicklookResizeFrame;
const inQuicklook=()=>state.page==='run';
const inCloud=()=>inQuicklook()&&view().quicklookView!=='list';
function lootOptions(){const current=options();return inQuicklook()?runValuationOptions(current,view().ignoreFleaLevel):current;}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3500);}
async function api(path,market=state.market,signal){
  try{
    return await withTimeout(signal,45000,async requestSignal=>{
      const response=await fetch(`/api/${path}${path.includes('?')?'&':'?'}market=${market}`,{signal:requestSignal});
      const result=await response.json();if(!response.ok)throw new Error(result.error||'请求失败');return result;
    });
  }catch(error){if(error.name==='TimeoutError'||error.name==='AbortError')throw new Error('行情连接超时，请点击刷新重试');throw error;}
}
function syncControls(){
  document.body.dataset.density='standard';
  const v=view();if(!CATEGORIES[v.category]&&v.category!=='all')v.category='all';
  if(!['all','short','favorites'].includes(v.filter))v.filter='all';
  if(document.activeElement!==$('#search'))$('#search').value=state.search;
  $('#include-events').checked=v.includeEvents===true;
  $$('button[data-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===state.page)));
  syncWorkspace();
  $$('[data-market]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.market===state.market)));
  document.documentElement.dataset.theme='dark';
  motion.nav();
}
function rebuild(){
  if(!data)return;
  lastReassessedAt=Date.now();
  const previousProfile=JSON.stringify(state.profiles[state.market]);
  state.profiles[state.market]=resolveTradingProfile(state.profiles[state.market],data);
  if(previousProfile!==JSON.stringify(state.profiles[state.market]))persist();
  profileComplete=hasFullProgress(state.profiles[state.market],data);
  signalCache.clear();itemSignalCache.clear();rows={loot:cachedRows(data,'loot',lootOptions()),flips:cachedRows(data,'flips',{...options(),onlyExecutable:false,includeLosses:true}),crafts:cachedRows(data,'crafts',{...options(),includeLosses:true})};
  catalogRows=cachedRows(data,'catalog',lootOptions());catalogById=new Map(catalogRows.map(r=>[r.id,r]));routeIndex=new Map();
  for(const r of [...rows.flips,...rows.crafts])for(const id of new Set([r.item.id,...(r.recipe||[]).map(m=>m.item.id)])){
    if(!routeIndex.has(id))routeIndex.set(id,[]);routeIndex.get(id).push(r);
  }
  refreshSignals();
}
function refreshSignals(){
  signalCache.clear();itemSignalCache.clear();
  sellRecommendations=SELL_RECOMMENDATIONS_ENABLED&&data?collectSellRecommendations(data,{...signalsInfo,entries:historyBook},options()):[];
}
function switchPage(page){
  page=VISIBLE_PAGES.includes(page)?page:'items';
  if(state.page===page)return;
  if(state.page==='items')sellViewPosition=sellPosition();
  screenScroll[state.page]={list:$('#'+moduleForPage(state.page)).scrollTop,cloud:$('#loot .quicklook-board')?.scrollTop||0};
  const direction=PAGES.indexOf(page)>PAGES.indexOf(state.page)?1:-1;
  motion.changePage(()=>{
    state.page=page;animateNext=false;syncControls();rebuild();render();
    $('#'+moduleForPage(page)).scrollTop=screenScroll[page].list;
    if(inCloud()&&$('#loot .quicklook-board'))$('#loot .quicklook-board').scrollTop=screenScroll[page].cloud;
  },direction);
  history.replaceState(null,'',`?market=${state.market}&view=${page}`);saveNavigation();persist();
}
function syncWorkspace(){
  const page=state.page,mod=moduleForPage(page);
  document.body.dataset.page=page;
  const titles={items:['01','物品一览'],run:['02','跑刀速览'],flips:['03','商人倒货'],crafts:['04','藏身处制作']};
  $('#page-number').textContent=titles[page][0];$('#page-title').textContent=titles[page][1];
  $$('[data-page-count]').forEach(el=>el.hidden=el.dataset.pageCount!==mod);
  $('#surge-filter').hidden=!supportsSurgeFilter(page);
  $('#flip-sort-control').hidden=page!=='flips';$('#flip-sort').value=view().flipSort;
  $$('[data-module]').forEach(el=>el.hidden=el.dataset.module!==mod);
  syncQuicklook();
}
function syncQuicklook(){
  const active=inQuicklook(),cloud=inCloud();
  document.body.dataset.quicklook=cloud?'cloud':active?'list':'off';
  $('#quicklook-controls').hidden=!active;$('#quicklook-presets').hidden=!active;
  $('#standard-context').hidden=active;
  if(active){
    const v=view();
    $$('[data-quicklook-preset]').forEach(b=>b.setAttribute('aria-pressed',String(v.quicklookPreset===b.dataset.quicklookPreset)));
  }
  $('#search-clear').hidden=!state.search;
  $$('[data-quicklook-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.quicklookView===view().quicklookView)));
  $('#loot').classList.toggle('quicklook-view',cloud);
  $('#loot').setAttribute('aria-label',active?'跑刀速览物品':'物品一览');
}
function renderQuicklookTypeChoices(selected){
  $('#quicklook-type-options').innerHTML=Object.entries(SCAVENGING_CATEGORIES).map(([key,label])=>`<label class="type-choice"><input type="checkbox" data-quicklook-type="${key}" ${selected.includes(key)?'checked':''}><span>${esc(label)}</span></label>`).join('');
}
function resetCurrentFilters(){
  const v=view();Object.assign(v,safeView({includeEvents:v.includeEvents,quicklookView:v.quicklookView,quicklookViewRevision:v.quicklookViewRevision}));
  state.search='';
  syncControls();rebuild();render();persist();
}

function historyFor(item){if(item.valuationId)item=data.items[item.valuationId];return historyCache.peek(`${state.market}:${item.id}`)||historyBook[item.id];}
function signal(row){
  const key=row.id;if(signalCache.has(key))return signalCache.get(key);
  const itemKey=row.item.id+(row.kind==='loot'&&inQuicklook()?':run':':player');
  const valuationOptions=row.kind==='loot'?lootOptions():options();
  let s=itemSignalCache.get(itemKey);
  if(!s){
    // Signals always use the displayed dashboard batch. On-demand charts are separate.
    const summary=historyBook[row.item.valuationId||row.item.id]?.summary;
    s=summary?analyzeHistorySummary(summary,row.item,data,valuationOptions):{short:false,watch:false,long:false,points:[]};itemSignalCache.set(itemKey,s);
  }
  const stable=row.kind==='loot'?{long:s.long,reason:s.longReason,days:s.longDays}:(ledger===null?{long:false}:profitStability(ledger,row,data,options()));
  const short=s.short===true&&isPriceOpportunity(row,s),watch=!short&&s.watch===true;
  const result={...s,short,watch,state:short?'confirmed':watch?'watch':'normal',long:stable.long&&(row.kind==='loot'||row.profit>0),longReason:stable.reason,longDays:stable.days};signalCache.set(key,result);return result;
}
const itemSearch=createItemSearch();
function matches(row){
  const v=view(),c=criteria(),i=row.item,quick=row.kind==='loot'&&inQuicklook();
  const term=state.search.trim().toLowerCase(),lookup=quick&&Boolean(term);
  if((quick||state.page==='items')&&isEventItem(i)&&!v.includeEvents)return false;
  if(quick&&!matchesRunScope(row,{search:term,quicklookTypes:activeRunTypes(v),minValue:RUN_MIN_VALUE}))return false;
  if(row.kind==='craft'&&v.station!=='all'&&row.station?.id!==v.station)return false;
  if(row.kind==='flip'&&((v.flipSource==='direct'&&row.isBarter)||(v.flipSource==='barter'&&!row.isBarter)))return false;
  if(row.kind==='flip'&&v.hideLowOffers&&lowOfferCount(i))return false;
  if(row.kind==='flip'&&c.onlyExecutable&&row.execution?.executable!==true)return false;
  if(!quick&&v.category!=='all'&&v.category!==i.category)return false;
  if(!quick&&v.filter==='favorites'&&!state.favorites[state.market].includes(i.id))return false;
  if(v.filter==='short'&&!signal(row).short)return false;
  if(row.kind==='loot'&&!quick&&(c.minSlot||0)>row.slotValue)return false;
  const profit=row.kind==='flip'?row.unitProfit:row.profit,purchase=row.kind==='flip'?row.unitPurchase:row.purchase;
  if(row.kind!=='loot'&&((c.minProfit>0&&(!Number.isFinite(profit)||c.minProfit>profit))||(c.budget>0&&(!Number.isFinite(purchase)||purchase>c.budget))))return false;
  if(row.kind==='craft'&&c.maxHours>0&&row.hours>c.maxHours)return false;
  if(!term)return true;
  return itemSearch.matches(row,term);
}
function tags(r,s){
  const risk=data.flea.enabled&&!r.item.types.includes('noFlea')&&lowOfferCount(r.item);
  const vendor=data.traders[r.vendor?.trader]?.name;
  const traderWins=vendor&&Number.isFinite(r.traderNet)&&r.channel!=='跳蚤';
  return ((!data.flea.enabled||r.item.types.includes('noFlea'))?'<span class="tag banned-tag">跳蚤禁售</span>':'')+
    (r.status==='等级不足'?`<span class="tag level-tag">跳蚤 Lv.${Math.max(data.flea.minPlayerLevel||15,r.item.fleaLevel||0)}</span>`:'')+
    (risk?`<span class="tag quote-risk" title="当前仅 ${r.item.offers} 条报价">报价数过低 <b>${r.item.offers}</b></span>`:'')+
    (traderWins?`<span class="tag trader-tag"${Number.isFinite(r.fleaReferenceNet)?` title="较跳蚤 ${sign(r.traderNet-r.fleaReferenceNet)}"`:''}>卖 ${esc(vendor)}</span>`:'')+
    (s.short?`<span class="tag short-tag">${icon('trend')}${s.riseWindow==='24h'?'24h':'7日'} ${percent(s.riseChange)}</span>`:'')+
    (s.watch?'<span class="tag watch-tag">观察中</span>':'')+
    (r.item.eventOnly||r.eventOnly?'<span class="tag event-tag">活动限定</span>':'');
}
function metric(label,value){return `<div><label>${label}</label><b>${value}</b></div>`;}
function quicklookTile(r,cell,index){
  const i=r.item,s=signal(r),tone=opportunityTone(r,s),old=quicklookPrices.get(r.id);
  const amount=r.slotValue>=10000?(Math.round(r.slotValue/1000)/10).toLocaleString('zh-CN',{maximumFractionDigits:1}):fmt(r.slotValue);
  const unit=Number.isFinite(r.slotValue)?r.slotValue>=10000?'万':'₽':'';
  const packCount=i.types.includes('ammoBox')?(i.containsItems||[]).reduce((sum,p)=>sum+p.count,0):0;
  const name=(cell.group==='lookup'?i.name:i.shortName||i.name)+(packCount?' ×'+packCount:'');
  return `<button class="quicklook-tile ${tone} tier-${cell.tier}${cell.w>=cell.h*1.35?' cloud-wide':''}${old!==undefined&&old!==r.slotValue?' quote-changed':''}" data-open="${esc(r.id)}" data-cloud-id="${esc(r.id)}" data-cloud-group="${cell.group}" style="grid-column:${cell.x+1}/span ${cell.w};grid-row:${cell.y+1}/span ${cell.h};--order:${Math.min(index,12)}" aria-label="${esc(i.name)}，单格利润 ${fmt(r.slotValue)} 卢布，查看明细" title="${esc(i.name)} · 利润/格 ₽${fmt(r.slotValue)}">
    <span class="cloud-art">${image(i.art||i.image,'','cloud-image',i.image)}</span>
    <span class="cloud-caption"><span class="cloud-name">${esc(name)}</span><span class="cloud-value"><strong>${amount}</strong><span>${unit}</span></span></span>
  </button>`;
}
function renderQuicklook(){
  const root=$('#loot');
  if(!root.querySelector('.quicklook-unified'))root.innerHTML=`<div class="quicklook-board quicklook-unified"><div class="quicklook-grid"></div><button class="load-more" data-more="loot" hidden>更多结果</button></div>`;
  const key=JSON.stringify([state.market,view(),state.density,state.search.trim().toLowerCase()]);
  const previous=key===quicklookKey?quicklookPlan:null;
  const grid=root.querySelector('.quicklook-grid'),board=grid.parentElement;
  const compact=state.density==='compact',height=board.clientHeight-20,lookup=Boolean(state.search.trim());
  const shown=lookup?visible.loot.slice(0,limit.loot):visible.loot;
  const plan=quicklookLayout(shown,{width:board.clientWidth-20,height,compact,lookup,previous});
  board.classList.toggle('is-lookup',lookup);
  if(!lookup)$('#loot-count').textContent=fmt(plan.cells.length);
  grid.style.height=(plan.height+20)+'px';grid.style.gridTemplateRows=plan.tracks.map(n=>n+'px').join(' ');
  board.querySelector('.load-more').hidden=!lookup||shown.length===visible.loot.length;
  if(key!==quicklookKey)board.scrollTop=0;
  grid.style.setProperty('--cloud-columns',plan.columns);grid.style.setProperty('--cloud-rows',plan.rows);
  const focused=root.contains(document.activeElement)?document.activeElement.dataset.cloudId:null;
  const existing=new Map([...root.querySelectorAll('[data-cloud-id]')].map(el=>[el.dataset.cloudId,el]));
  const markup=new Map(),byId=new Map(visible.loot.map(r=>[r.id,r]));
  const tiles=plan.cells.map((c,index)=>{
    const html=quicklookTile(byId.get(c.id),c,index),old=existing.get(c.id);markup.set(c.id,html);
    if(old&&quicklookMarkup.get(c.id)===html)return old;
    const template=document.createElement('template');template.innerHTML=html;const fresh=template.content.firstElementChild;
    if(!old)return fresh;
    preserveImages(old,fresh);
    for(const attribute of ['class','style','title','aria-label','data-cloud-group'])old.setAttribute(attribute,fresh.getAttribute(attribute));
    old.replaceChildren(...fresh.childNodes);return old;
  });
  reconcileChildren(grid,tiles);
  quicklookPlan=plan;quicklookKey=key;quicklookMarkup=markup;
  quicklookPrices=new Map(visible.loot.map(r=>[r.id,r.slotValue]));
  if(focused)root.querySelector(`[data-cloud-id="${focused}"]`)?.focus({preventScroll:true});
}
function card(r,index){
  const i=r.item,s=signal(r),loot=r.kind==='loot',craft=r.kind==='craft',fav=state.favorites[state.market].includes(i.id);
  const perItem=loot&&!inQuicklook(),vendor=data.traders[r.vendor?.trader]?.name;
  const profit=r.kind==='flip'?r.unitProfit:r.profit;
  const label=loot?(perItem?'利润/件':'利润/格'):craft?'利润/批':'利润/件';
  const value=loot?fmt(perItem?r.net:r.slotValue):sign(profit);
  const ratio=r.kind==='flip'&&Number.isFinite(r.roi)?`（${fmt(r.roi*100)}%）`:'';
  const actor=craft?r.station:r.trader;
  const timing=craft?`<span class="craft-timing"><span>${duration(r.seconds)} · ×${r.count}</span><span>时薪 ${sign(r.hourly)}</span></span>`:`<span>${r.count>1?'产出 ×'+fmt(r.count):''}${Number.isFinite(r.limit)?`${r.count>1?' · ':''}限购 ${fmt(r.limit)}`:''}</span>`;
  const route=loot?'':`<div class="route">${image(actor?.image)}<span>${esc(actor?.name||'未知')} ${craft?'Lv.'+r.level:loyaltyBadge(r.level,actor)} · ${craft?'制作':r.isBarter?'兑换':'直购'}${r.execution?.missing.some(x=>/Lv\.|LL|任务|等级|版本/.test(x))?' <b class="condition-tag">未解锁</b>':''}</span>${timing}</div>`;
  const ingredients=r.recipe?`<div class="ingredients">${r.recipe.slice(0,6).map(m=>`<span class="ingredient" title="${esc(m.item.name)} · ${m.tool?'可复用工具':esc(m.source)}">${image(m.item.image)}<span>${esc(m.item.shortName)} <i>×${m.count}</i>${m.tool?' ⌁':''}</span></span>`).join('')}${r.recipe.length>6?`<span class="ingredient">+${r.recipe.length-6} 项</span>`:''}</div>`:'';
  const traderBest=r.channel!=='跳蚤'&&Number.isFinite(r.traderNet),difference=Number.isFinite(r.fleaReferenceNet)&&Number.isFinite(r.traderNet)?(traderBest?r.traderNet-r.fleaReferenceNet:r.fleaReferenceNet-r.traderNet):null;
  const metrics=loot&&state.page==='run'?metric('跳蚤最低价',fmt(i.price))+metric(traderBest?'较 跳蚤':vendor?`较 ${esc(vendor)}`:'商人对比',difference===null?'—':sign(difference)):'';
  const extra=loot&&state.page==='run'?`<span>${i.width} × ${i.height} 格</span>${perItem?'':`<span>利润/件 ₽${fmt(r.net)}</span>`}`:
    '';
  if(craft&&state.page==='crafts'){
    return `<article style="--order:${Math.min(index,7)}" class="card kind-craft craft-order ${index===0?'craft-feature':index<3?'craft-horizontal':''} ${opportunityTone(r,s)}" data-row="${esc(r.id)}" data-open="${esc(r.id)}">
      <div class="card-main" role="button" tabindex="0" data-open="${esc(r.id)}" aria-label="查看${esc(i.name)}明细">
        <div class="craft-art">${image(i.art||i.image,i.name,'',i.image)}</div>
        <div class="craft-identity"><span class="craft-index">${String(index+1).padStart(2,'0')}</span><div class="craft-name" title="${esc(i.name)}">${esc(i.name)}</div><div class="item-category">${tags(r,s)}</div></div>
        <div class="craft-station">${image(actor?.image)}<span>${esc(actor?.name||'未知')} Lv.${r.level} <span class="craft-output">产出 ×${r.count}</span>${r.execution?.missing.some(x=>/Lv\.|LL|任务|等级|版本/.test(x))?' <b class="condition-tag">未解锁</b>':''}</span></div>
        <div class="craft-profit" style="--profit-length:${value.length}"><strong>${value}</strong><span>${label}</span></div>
        <div class="craft-facts">${metric('用时',duration(r.seconds))}${metric('时薪',sign(r.hourly))}</div>
        ${ingredients}
      </div>
      <div class="card-tail"><button class="favorite ${fav?'active':''}" data-favorite="${i.id}" aria-label="${fav?'取消收藏':'收藏'}${esc(i.name)}" aria-pressed="${fav}">${icon('star')}</button></div>
    </article>`;
  }
  return `<article style="--order:${Math.min(index,7)}" class="card kind-${esc(r.kind)}${perItem?' overview-card':''} ${opportunityTone(r,s)}" data-row="${esc(r.id)}" data-open="${esc(r.id)}">
  <div class="card-main" role="button" tabindex="0" data-open="${esc(r.id)}" aria-label="查看${esc(i.name)}明细">
    <div class="item-top"><div class="item-picture">${image(i.art||i.image,i.name,'',i.image)}${loot?`<span class="rank">${index+1}</span>`:''}</div><div class="item-info"><div class="item-name" title="${esc(i.name)}">${esc(i.shortName||i.name)}</div><div class="item-category">${i.isPreset&&i.category!=='weapon'?'<span class="tag">装备预设</span>':''}${tags(r,s)||(i.isPreset?'':esc(CATEGORIES[i.category]))}</div></div><div class="money" style="--profit-length:${value.length+ratio.length}"><strong class="${loot?'':profit<0?'negative':'positive'}">${value}${ratio?`<span class="profit-roi">${ratio}</span>`:''}</strong><span class="unit">${label}</span></div></div>
    ${route}${ingredients}${metrics?`<div class="metrics metrics-loot">${metrics}</div>`:''}${extra?`<div class="card-extra">${extra}</div>`:''}</div>
    <div class="card-tail"><span class="tail-spacer"></span><button class="favorite ${fav?'active':''}" data-favorite="${i.id}" aria-label="${fav?'取消收藏':'收藏'}${esc(i.name)}" aria-pressed="${fav}">${icon('star')}</button></div></article>`;
}
function retainOrder(next,ids,key=row=>row.id){
  const byId=new Map(next.map(row=>[key(row),row])),kept=[];
  for(const id of ids||[])if(byId.has(id)){kept.push(byId.get(id));byId.delete(id);}
  return [...kept,...next.filter(row=>byId.has(key(row)))];
}
function recommendationMarkup(preserve){
  if(state.page!=='items'||!SELL_RECOMMENDATIONS_ENABLED)return '';
  const oldIds=preserve?$$('#sell-track [data-sell-id]').map(el=>el.dataset.sellId):[];
  const recommendations=retainOrder(sellRecommendations.slice(0,10),oldIds,row=>row.itemId);
  const cards=recommendations.map(r=>`<div class="sell-card" role="listitem" data-row="${esc(r.itemId)}"><button type="button" class="sell-tile" data-sell-id="${esc(r.itemId)}" data-open="${esc(r.itemId)}" data-detail-mode="sell" aria-label="${esc(r.item.name)}，利润 ${fmt(r.net)} 卢布，查看出货"><span class="sell-identity">${image(r.item.image,'')}<span class="sell-copy"><strong>${esc(r.item.name)}</strong>${Number.isFinite(Date.parse(r.quoteAt))?`<span class="sell-time">${quoteTime(r.quoteAt)}</span>`:''}</span></span><span class="sell-net"><span>利润</span><b>₽${fmt(r.net)}</b></span><span class="sell-extra"><span>较常态增收</span><b>₽${sign(r.extraNet)}</b></span></button></div>`).join('')||'<p class="sell-empty">暂无出货推荐</p>';
  return `<section id="sell-recommendations" class="sell-strip" data-row="sell-recommendations" aria-labelledby="sell-title"><div class="sell-toolbar"><h2 id="sell-title" class="sell-heading">出货推荐</h2><button id="sell-toggle" class="sell-toggle" type="button" aria-label="${sellExpanded?'收起':'展开'}出货推荐" aria-expanded="${sellExpanded}" aria-controls="sell-track">${icon('chevron')}</button></div><div class="sell-carousel${recommendations.length>1?' has-pages':''}"><div class="sell-nav" data-sell-controls role="group" aria-label="出货推荐翻页"${sellExpanded&&recommendations.length>1?'':' hidden'}><button type="button" data-sell-page="-1" aria-label="上一条推荐" aria-controls="sell-track">${icon('chevron')}</button><span class="sr-only" data-sell-position aria-live="off">1 / ${recommendations.length}</span><button type="button" data-sell-page="1" aria-label="下一条推荐" aria-controls="sell-track">${icon('chevron')}</button></div><div id="sell-track" class="sell-track" role="list" tabindex="0" aria-label="出货推荐，自动翻页，可手动滚动"${sellExpanded?'':' hidden'}>${cards}</div></div></section>`;
}
function sellPosition(){
  const track=$('#sell-track');if(!track||state.page!=='items'||!sellExpanded||track.hidden)return sellViewPosition;
  const edge=track.getBoundingClientRect().left,first=[...track.querySelectorAll('[data-sell-id]')].find(el=>el.getBoundingClientRect().right>edge);
  return {left:track.scrollLeft,id:first?.dataset.sellId,offset:first?first.getBoundingClientRect().left-edge:0,focus:track.contains(document.activeElement)?document.activeElement.dataset.sellId||'track':null};
}
function restoreSellPosition(position){
  const track=$('#sell-track');if(!track||track.hidden)return;
  if(position){
    track.scrollLeft=position.left;
    const target=[...track.querySelectorAll('[data-sell-id]')].find(el=>el.dataset.sellId===position.id);
    if(target)track.scrollLeft+=target.getBoundingClientRect().left-track.getBoundingClientRect().left-position.offset;
    if(position.focus&&!$('dialog[open]')){const focus=[...track.querySelectorAll('[data-sell-id]')].find(el=>el.dataset.sellId===position.focus);(focus||track).focus({preventScroll:true});}
  }
}
function toggleSellRecommendations(){
  if(!data||state.page!=='items')return;
  const list=$('#loot'),top=list.scrollTop;
  sellViewPosition=sellPosition();sellExpanded=!sellExpanded;
  render(true);list.scrollTop=top;$('#sell-toggle')?.focus({preventScroll:true});
}
function resetSellRecommendations(){sellViewPosition=null;sellReturnId=null;}
function anchors(){return Object.fromEntries([moduleForPage(state.page)].map(k=>{const el=$('#'+k),top=el.getBoundingClientRect().top;const first=[...el.querySelectorAll('.card')].find(c=>c.getBoundingClientRect().bottom>top);return [k,{top:el.scrollTop,id:first?.dataset.row,offset:first?first.getBoundingClientRect().top-top:0}];}));}
function render(preserve=false){
  const before=animateNext?motion.capture($('#'+moduleForPage(state.page))):null;
  if(!data)return;syncQuicklook();const savedAnchors=preserve?anchors():null,savedSell=state.page==='items'?sellPosition():null,counts={};for(const r of (rows[moduleForPage(state.page)]||rows.loot))counts[r.item.category]=(counts[r.item.category]||0)+1;
  const focused=document.activeElement,focusRow=focused?.closest('.card')?.dataset.row,focusFavorite=focused?.dataset.favorite,focusSellToggle=focused?.id==='sell-toggle',focusSellPage=focused?.dataset.sellPage;
  $('#category').innerHTML=`<option value="all">全部分类 · ${(rows[moduleForPage(state.page)]||rows.loot).length}</option>`+Object.entries(CATEGORIES).map(([k,n])=>`<option value="${k}">${n} · ${counts[k]||0}</option>`).join('');$('#category').value=view().category;
  if(!rows.crafts.some(r=>r.station?.id===view().station))view().station='all';

  for(const key of [moduleForPage(state.page)]){
    const lookup=key==='loot'&&inQuicklook()&&Boolean(state.search.trim());
    const catalogSearch=state.page==='items'&&(Boolean(state.search.trim())||view().filter==='favorites');
    visible[key]=(lookup||catalogSearch?catalogRows:rows[key]).filter(matches);
    if(key==='loot'){
      if(lookup){
        const term=state.search.trim().toLowerCase();
        const relevance=r=>itemSearch.relevance(r,term);
        visible[key].sort((a,b)=>relevance(b)-relevance(a)||(b.slotValue??-Infinity)-(a.slotValue??-Infinity)||a.id.localeCompare(b.id));
      }
      else if(inQuicklook())visible[key]=visible[key].map(r=>({...r,quicklookScore:lootPriority(r,signal(r))})).sort(compareLootPriority);
      else visible[key].sort((a,b)=>(b.net??-Infinity)-(a.net??-Infinity)||a.id.localeCompare(b.id));
    }
    if(key==='flips'){
      const descending=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?b-a:Number.isFinite(a)?-1:Number.isFinite(b)?1:0;
      visible[key].sort((a,b)=>(view().flipSort==='roi'?descending(a.roi,b.roi):0)||descending(a.unitProfit,b.unitProfit)||a.id.localeCompare(b.id));
    }
    const orderKey=JSON.stringify([state.market,state.page,state.search,view()]),previousOrder=displayedOrders.get(state.page);
    if(preserve&&previousOrder?.key===orderKey)visible[key]=retainOrder(visible[key],previousOrder.ids);
    displayedOrders.set(state.page,{key:orderKey,ids:visible[key].slice(0,limit[key]).map(row=>row.id)});
    $('#'+key+'-count').textContent=fmt(visible[key].length);
    if(key==='loot'&&inCloud()&&visible.loot.length){renderQuicklook();continue;}
    let message=inQuicklook()?'调整筛选，或搜索物品查价。':'尝试放宽分类、预算或解锁条件。',title='暂无符合条件的机会';
    if(lookup||catalogSearch){title='未找到物品';message='试试名称、拼音或英文名。';}
    if(!lookup&&view().filter==='favorites'){title='暂无收藏';message='点星标即可收藏。';}
    if(view().filter==='short'){title=signalsLoading?'正在核对涨价机会':'暂无符合条件的涨价机会';message='尝试放宽筛选，或稍后查看新行情。';}
    const listMarkup=visible[key].slice(0,limit[key]).map(card).join('')||`<div class="empty">${icon(view().filter==='favorites'?'star':'search')}<strong>${title}</strong><p>${message}</p>${key==='loot'&&inQuicklook()?'<button data-page="items">在物品一览中查找</button>':''}<button data-reset>重置筛选</button></div>`;
    updateCardList($('#'+key),recommendationMarkup(preserve)+listMarkup);
    if(visible[key].length>limit[key])$('#'+key).insertAdjacentHTML('beforeend',`<button class="load-more" data-more="${key}">继续查看 ${Math.min(40,visible[key].length-limit[key])} 项 ${icon('arrow-down')}</button>`);
    if(savedAnchors){const a=savedAnchors[key],el=$('#'+key),target=[...el.querySelectorAll('.card')].find(c=>c.dataset.row===a.id);el.scrollTop=a.top;if(target)el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top-a.offset;}
    else $('#'+key).scrollTop=0;
  }
  if(state.page==='items'){restoreSellPosition(savedSell);sellCarousel?.sync();}
  if(focusSellToggle&&!focused.isConnected&&!$('dialog[open]'))$('#sell-toggle')?.focus({preventScroll:true});
  if(focusSellPage&&!focused.isConnected&&!$('dialog[open]'))$(`[data-sell-page="${focusSellPage}"]`)?.focus({preventScroll:true});
  if(focusRow&&!focused.isConnected){const row=$$('.card').find(el=>el.dataset.row===focusRow);(focusFavorite?row?.querySelector('[data-favorite]'):row?.querySelector('.card-main'))?.focus({preventScroll:true});}
  $$('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===view().filter)));
  $('#favorite-count').textContent=state.favorites[state.market].length||'';renderFilterSummary();
  $('#coverage').textContent='每30秒检查行情';

  if(animateNext){motion.reflow($('#'+moduleForPage(state.page)),before);animateNext=false;}
}
function renderFilterSummary(){
  const v=view(),chips=[];
  if(!inQuicklook()&&v.category!=='all')chips.push(['category',CATEGORIES[v.category]]);
  if(state.page==='crafts'&&v.station!=='all')chips.push(['station',data.stations[v.station]?.name||'制作设施']);
  if(state.page==='flips'&&v.flipSource!=='all')chips.push(['flipSource',v.flipSource==='direct'?'只看直购':'只看兑换']);
  if(state.page==='flips'&&v.hideLowOffers)chips.push(['hideLowOffers','隐藏低报价数']);
  if(view().includeEvents)chips.push(['events','含活动品']);
  for(const [key,label] of [['minSlot','单格 ≥'],['minProfit','利润 ≥'],['budget','预算 ≤'],['maxHours','工时 ≤'],['onlyExecutable','条件已满足']]){
    if(inQuicklook()&&key==='minSlot')continue;
    const n=criteria()[key];if(n)chips.push([key,typeof n==='boolean'?label:label+' '+fmt(n)+(key==='maxHours'?'h':'')]);
  }
  const selected=activeRunTypes(v);
  const count=inQuicklook()?selected.length:chips.length;
  $('#filter-label').textContent='筛选';
  $('#filter-button').setAttribute('aria-label',inQuicklook()?`筛选，已选 ${selected.length} 种物品类型`:'筛选');
  $('#filter-button').title=inQuicklook()?selected.map(key=>SCAVENGING_CATEGORIES[key]||key).join('、'):'';
  $('#filter-active').hidden=!count;$('#filter-active').textContent=count;
  $('#active-filters').hidden=!chips.length;$('#active-filters').innerHTML=chips.map(([key,label])=>`<button data-clear-filter="${key}" aria-label="移除${esc(label)}筛选">${esc(label)}${icon('x')}</button>`).join('');
}

function updateStatus(){
  if(!data)return;
  const at=new Date(data.fetchedAt),time=at.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
  const archived=data.offlineSeed||at.toDateString()!==new Date().toDateString();
  $('#status').textContent=archived?`快照 ${at.getMonth()+1}/${at.getDate()} ${time}`:'本站同步 '+time;
}
function warning(message){$('#warning').hidden=!message;$('#warning').textContent=message||'';$('#connection-dot').classList.toggle('offline',Boolean(message));}
function queueApply(){
  const pending=Boolean(pendingDashboard);$('#pending').hidden=!pending;
  if(!pending)return;
  if(data&&document.hidden){
    $('#pending-countdown').textContent='返回页面后更新';
    $('#pending').style.setProperty('--remaining','1');return;
  }
  applyPending();
}
function applyPending(){
  const bundle=pendingDashboard;if(!bundle||bundle.market!==state.market)return;
  pendingDashboard=null;historyCache.invalidateMarket(state.market);
  // No paint or await between snapshot, signals, ledger and their derived prices.
  data=bundle.snapshot;historyBook=bundle.signals.entries||{};signalsInfo=bundle.signals;ledger=Array.isArray(bundle.ledger)?bundle.ledger:null;
  ledgerRecovery.cancel();ledgerAbort?.abort();activeLedgerKey=JSON.stringify([bundle.market,bundle.modelVersion,bundle.ledgerRevision]);
  if(ledger===null){
    const key=activeLedgerKey,controller=new AbortController();ledgerAbort=controller;
    dashboardClient.ledger(bundle,{signal:controller.signal}).then(records=>{
      if(controller.signal.aborted||key!==activeLedgerKey||bundle.market!==state.market)return;
      ledger=records;signalCache.clear();
    }).catch(error=>{
      if(error.status===409&&!controller.signal.aborted&&key===activeLedgerKey&&bundle.market===state.market)ledgerRecovery.request(key);
    });
  }
  rebuild();updateStatus();quicklookPlan=null;
  render(true);refreshOpenDetail();loadDetailHistory(true);$('#pending').hidden=true;
}
function stageDashboard(bundle,revision=null){
  if(bundle.market!==state.market)return;
  pendingDashboard={...bundle,snapshot:applyCategoryMetadata(applyEventMetadata(bundle.snapshot))};
  receivedRevision=bundle.revision??revision;
  try{queueApply();}
  catch(error){
    if(document.body.dataset.loading==='true'){
      data=null;receivedRevision=null;ledgerAbort?.abort();
      dashboardClient.discard(bundle.market);
    }
    throw error;
  }
}
function reassessCurrentTime(){
  if(document.hidden||!data)return;
  // Re-evaluate the displayed batch independently of network backoff.
  const elapsed=Date.now()-lastReassessedAt;
  if(elapsed>=0&&elapsed<SIGNAL_RECHECK_MS)return;
  lastReassessedAt=Date.now();cachedRows.invalidate(data);rebuild();quicklookPlan=null;render(true);refreshOpenDetail();loadDetailHistory();
}
function scheduleMarketPoll(delay=MARKET_POLL_MS){
  clearTimeout(pollTimer);
  if(document.hidden)return;
  pollTimer=setTimeout(pollMarket,Math.max(data?MARKET_POLL_MS:5000,Math.min(2147483647,Number(delay)||MARKET_POLL_MS)));
}
async function pollMarket(){
  clearTimeout(pollTimer);
  if(document.hidden)return;
  reassessCurrentTime();
  if(pollBusy||busy){scheduleMarketPoll();return;}
  if(!data){refresh();return;}
  const market=state.market,controller=new AbortController();pollAbort=controller;pollBusy=true;
  let delay=MARKET_POLL_MS;
  try{
    const status=await withTimeout(controller.signal,MARKET_STATUS_TIMEOUT_MS,signal=>dashboardClient.status(market,{signal}));
    if(controller.signal.aborted||document.hidden||market!==state.market)return;
    // retryAfterMs controls collection, not this read-only version query.
    if(status.revision!==receivedRevision){const outcome=await refresh(false,status);delay=Math.max(delay,outcome?.pollDelayMs||0);}
    else {pollFailures=0;warning(status.warning||data.warning||data.collectionWarning||'');}
  }catch(error){
    if(!controller.signal.aborted&&market===state.market){
      delay=Math.max(error.retryAfterMs||0,MARKET_POLL_MS*2**Math.min(++pollFailures,3));
      warning('行情暂未更新，保留上次成功快照。');
    }
  }finally{
    if(pollAbort===controller){pollBusy=false;pollAbort=null;scheduleMarketPoll(delay);}
  }
}
function refreshOpenDetail(){
  if(!detailRow||!$('#detail-dialog').open)return;
  const fresh=detailRow.catalog?catalogById.get(detailRow.id):Object.values(rows).flat().find(r=>r.id===detailRow.id);
  if(!fresh){
    historyCache.cancel();detailSequence++;
    $('#detail-content').dataset.tone='neutral';
    $('#detail-content').innerHTML=`<h2 id="detail-title">${esc(detailRow.item.name)}</h2><p>当前行情中已无这条路线，请重新搜索物品。</p>`;return;
  }
  const scroll=$('#detail-content').scrollTop;
  const detailKey=(element,index)=>(element.closest('[data-route-id]')?.dataset.routeId||'')+':'+(element.dataset.materialKey||element.className+':'+index);
  const expanded=new Set($$('#detail-content details').flatMap((d,n)=>d.open?[detailKey(d,n)]:[]));
  detailRow=fresh;renderDetailContent(fresh);historyDetail();
  $$('#detail-content details').forEach((d,n)=>d.open=expanded.has(detailKey(d,n)));
  $('#detail-content').scrollTop=scroll;
}
const nextPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
function loadingPhase(phase,message){
  $('#loading-title').textContent=message;
  $$('#market-loader [data-stage]').forEach((el,index)=>{el.classList.toggle('current',index===phase);el.classList.toggle('done',index<phase);});
}
function finishLoading(){document.body.dataset.loading='false';$('#market-stage').setAttribute('aria-busy','false');if(!document.body.dataset.readyMs){document.body.dataset.readyMs=String(Math.round(performance.now()));performance.mark('radar-ready');}}
async function refresh(force=false,observedStatus=null){
  if(busy)return;
  refreshAbort?.abort();const controller=new AbortController();refreshAbort=controller;
  const seq=++sequence,market=state.market;busy=true;$('#refresh').disabled=true;$('#refresh').classList.add('spin');
  let delay=MARKET_POLL_MS;
  if(!data){loading();warning('');$('#status').textContent='获取行情中';}
  try{
    if(!data){
      const cached=await dashboardClient.read(market);if(seq!==sequence)return;
      if(cached){
        loadingPhase(2,'正在还原市场情报');await nextPaint();if(seq!==sequence)return;
        try{
          stageDashboard(cached);finishLoading();
          warning(Date.now()-Date.parse(cached.snapshot.fetchedAt)>15*60000?'行情更新中，当前显示上次成功快照。':'');
        }catch{dashboardClient.discard(market);loading();}
      }
    }
    let result,revision=observedStatus?.revision??null,notice=observedStatus?.warning||'';
    if(force){
      const collected=await withTimeout(controller.signal,COLLECT_TIMEOUT_MS,signal=>dashboardClient.collect(market,{signal}));if(seq!==sequence)return;
      if(collected.status==='failed')throw new Error(collected.warning||'上游暂未提供新行情');
      result=collected.dashboard;notice=collected.warning||'';
      if(!result)throw new Error('刷新结果缺少完整行情');
      if(collected.status==='cooldown')toast(`刷新冷却中${collected.retryAfterMs>0?'，约 '+Math.ceil(collected.retryAfterMs/1000)+' 秒后可重试':''}。`);
      else if(collected.status==='unchanged')toast('已检查上游，暂无新报价。');
    }else{
      result=await dashboardClient.load(market,{signal:controller.signal,prefetchCatalog:!data});
    }
    if(seq!==sequence||controller.signal.aborted)return;
    if(!data){loadingPhase(1,'正在核对价格与利润');await nextPaint();if(seq!==sequence)return;}
    const snapshot=applyCategoryMetadata(applyEventMetadata(result.snapshot));
    warning(notice||snapshot.warning||snapshot.collectionWarning||(Date.now()-Date.parse(snapshot.fetchedAt)>15*60000?'行情更新中，当前显示上次成功快照。':''));
    if(!data){loadingPhase(2,'正在标记赚钱机会');await nextPaint();if(seq!==sequence)return;}
    stageDashboard({...result,snapshot},revision);finishLoading();pollFailures=0;
    const requested=params.get('item');if(requested&&data&&!detailRow){if(catalogById.has(requested))openDetail(requested);else toast('当前市场未找到这个物品。');params.delete('item');}
    return {ok:true,pollDelayMs:delay};
  }catch(error){
    if(seq!==sequence||controller.signal.aborted||error.recovering===true)return;
    if(!force){
      pollFailures++;
      const backoff=data?MARKET_POLL_MS*2**Math.min(pollFailures,3):Math.min(60000,5000*2**Math.min(pollFailures-1,4));
      delay=Math.max(error.retryAfterMs||0,[401,403,429].includes(error.status)?60000:0,backoff);
    }
    warning(data?'行情暂未更新，保留上次成功快照。':'');if(data)updateStatus();else $('#status').textContent='等待恢复';
    if(!data){$('#market-loader').classList.add('failed');$('#loading-title').textContent='情报连接中断';$('#loading-retry').hidden=false;}
    return {ok:false,pollDelayMs:delay};
  }finally{if(seq===sequence){busy=false;$('#refresh').disabled=false;$('#refresh').classList.remove('spin');if(!pollBusy)scheduleMarketPoll(delay);}}
}
function loading(){
  $('#loading-retry').removeAttribute('data-boot');
  document.body.dataset.loading='true';$('#market-stage').setAttribute('aria-busy','true');$('#market-loader').classList.remove('failed');$('#loading-retry').hidden=true;
  loadingPhase(0,'正在接收市场情报');
  for(const k of ['loot','flips','crafts']){$('#'+k).innerHTML='';$('#'+k+'-count').textContent='—';}
  const categories='<option value="all">全部分类</option>'+Object.entries(CATEGORIES).map(([k,n])=>`<option value="${k}">${n}</option>`).join('');
  $('#category').innerHTML=categories;$('#category').value=view().category;
  $('#coverage').textContent='正在读取行情';

}
async function getHistory(item,market=state.market,force=false){
  if(item.valuationId)item=data.items[item.valuationId];
  const result=await historyCache.get(`${market}:${item.id}`,{force});
  signalCache.clear();itemSignalCache.clear();return result;
}
let chartSeries=[],chartActive=-1;
function chartMarkup(points){
  const filtered=(points||[]).filter(p=>p.timestamp>=Date.now()-chartDays*86400000).sort((a,b)=>a.timestamp-b.timestamp);
  chartSeries=[];chartActive=-1;
  if(filtered.length<2)return '<p>暂无价格走势</p>';
  const lo=Math.min(...filtered.map(p=>p.priceMin)),hi=Math.max(...filtered.map(p=>p.priceMin)),first=filtered[0].timestamp,last=filtered.at(-1).timestamp;
  chartSeries=filtered.map(p=>({...p,x:6+(p.timestamp-first)/(last-first||1)*376,y:112-(p.priceMin-lo)/(hi-lo||1)*96}));
  const path=chartSeries.map((p,i)=>`${i?'L':'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
  return `<div class="chart-wrap"><svg class="history-chart" viewBox="0 0 390 128" tabindex="0" role="img" aria-label="${chartDays}日价格走势，移动鼠标或按左右方向键查看报价"><defs><linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity=".17"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="M6 16H382M6 64H382M6 112H382" stroke="var(--line)" fill="none" stroke-dasharray="3 4"/><path d="${path}L382 118L6 118Z" fill="url(#chart-fill)" color="var(--accent)"/><path d="${path}" stroke="var(--accent)" stroke-width="2" fill="none" stroke-linejoin="round"/><g id="chart-cursor" hidden><line y1="8" y2="118" stroke="var(--accent)" stroke-dasharray="3 3"/><circle r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/></g></svg><div class="chart-tooltip" id="chart-tooltip" hidden><time></time><strong></strong></div></div><div class="chart-caption"><span>${clock(first)}</span><span>低 ₽${fmt(lo)} / 高 ₽${fmt(hi)}</span><span>${clock(last)}</span></div>`;
}
function showChartPoint(index){
  if(!chartSeries.length||!$('#chart-cursor'))return;
  chartActive=Math.max(0,Math.min(chartSeries.length-1,index));const p=chartSeries[chartActive];
  const cursor=$('#chart-cursor'),tip=$('#chart-tooltip');cursor.hidden=false;cursor.removeAttribute('hidden');
  cursor.querySelector('line').setAttribute('x1',p.x);cursor.querySelector('line').setAttribute('x2',p.x);
  cursor.querySelector('circle').setAttribute('cx',p.x);cursor.querySelector('circle').setAttribute('cy',p.y);
  tip.hidden=false;tip.querySelector('time').textContent=clock(p.timestamp);tip.querySelector('strong').textContent='₽ '+fmt(p.priceMin);
  tip.style.left=Math.max(18,Math.min(82,p.x/390*100))+'%';
}
function inspectChartPointer(event){
  const chart=event.target.closest('.history-chart');if(!chart||!chartSeries.length)return;
  const matrix=chart.getScreenCTM();if(!matrix)return;
  const x=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse()).x;
  let index=0;for(let n=1;n<chartSeries.length;n++)if(Math.abs(chartSeries[n].x-x)<Math.abs(chartSeries[index].x-x))index=n;
  showChartPoint(index);
}

function historyDetail(){
  if(!detailRow||!data||!$('#history-content'))return;const r=detailRow,s=signal(r),h=historyFor(r.item);
  if(r.item.currencyOnly){$('#history-content').innerHTML='<p>货币条目不提供跳蚤价格走势。</p>';return;}
  const summary=[Number.isFinite(s.baseline)?`<span>7日常态 <strong>${rub(s.baseline)}</strong></span>`:'',Number.isFinite(s.change7)?`<span>较常态 <strong>${percent(s.change7)}</strong></span>`:'',Number.isFinite(s.change24)?`<span>24h <strong>${percent(s.change24)}</strong></span>`:''].join('');
  $('#history-content').innerHTML=h?.points?`${chartMarkup(h.points)}${summary?`<div class="history-summary">${summary}</div>`:''}`:'<p>正在读取真实历史报价…</p>';
}

function channelComparison(r){
  const vendor=data.traders[r.vendor?.trader],fleaBest=r.fleaNet!==null&&r.channel==='跳蚤';
  const difference=Number.isFinite(r.fleaReferenceNet)&&Number.isFinite(r.traderNet)?(fleaBest?r.fleaReferenceNet-r.traderNet:r.traderNet-r.fleaReferenceNet):null;
  const unavailable=r.status==='禁售'?'跳蚤禁售':r.status==='等级不足'?'跳蚤 Lv.'+Math.max(data.flea.minPlayerLevel||15,r.item.fleaLevel||0):'暂无可用报价';
  return `<section class="detail-section"><h3>卖给谁</h3><div class="channel-comparison">
    <div class="${fleaBest?'chosen':''}"><span>跳蚤${fleaBest?icon('check'):''}</span><strong>₽${fmt(r.fleaReferenceNet)}</strong><small>${r.fleaNet===null?unavailable:'跳蚤手续费 ₽'+fmt(r.fee)}</small></div>
    <div class="${!fleaBest&&r.traderNet!==null?'chosen':''}"><span>${esc(vendor?.name||'商人')}${!fleaBest&&r.traderNet!==null?icon('check'):''}</span><strong>₽${fmt(r.traderNet)}</strong></div></div><div class="channel-difference"><span>较 ${fleaBest?esc(vendor?.name||'商人'):'跳蚤'}</span><b>${difference===null?'—':sign(difference)}</b></div></section>`;
}
function relatedRoutes(r){
  const routes=(routeIndex.get(r.item.id)||[]).filter(x=>x.id!==r.id),preset=data.items[r.item.defaultPreset],base=data.items[r.item.baseItem];
  const presetLink=preset?`<button class="preset-link" data-open="${preset.id}">${image(preset.image)}查看默认整枪估值 ${icon('chevron')}</button>`:base?`<button class="preset-link" data-open="${base.id}">查看基础武器 / 机匣 ${icon('chevron')}</button>`:'';
  if(!routes.length&&!presetLink)return '';
  const routeMarkup=x=>{
    const made=x.item.id===r.item.id,tool=x.recipe?.find(m=>m.item.id===r.item.id)?.tool;
    const actor=x.kind==='craft'?x.station:x.trader,label=made?(x.kind==='craft'?'制作产出':x.isBarter?'兑换取得':'商人直购'):(tool?'作为工具':'作为材料');
    const basis=x.kind==='craft'?'利润/批':'利润/件',profit=x.kind==='flip'?x.unitProfit:x.profit;
    return `<button class="related-route" data-open="${esc(x.id)}">${image(x.item.image)}<span><strong>${esc(x.item.shortName||x.item.name)}</strong><small>${label} · ${esc(actor?.name||'')}${x.level?' '+(x.kind==='craft'?'Lv.'+x.level:loyaltyBadge(x.level,actor)):''}</small></span><span class="related-profit"><b class="${Number.isFinite(profit)&&profit<0?'negative':''}">${sign(profit)}</b><small>${basis}</small></span>${icon('chevron')}</button>`;
  };
  return `<section class="detail-section"><h3>相关赚钱路线${routes.length?`<span class="count">${routes.length}</span>`:''}</h3>${presetLink}${routes.slice(0,5).map(routeMarkup).join('')}${routes.length>5?`<details class="more-routes"><summary>展开其余 ${routes.length-5} 条路线</summary>${routes.slice(5).map(routeMarkup).join('')}</details>`:''}</section>`;
}
function executionConditions(r,showSatisfied=true){
  const missing=r.execution?.missing||[],task=data.tasks?.[r.task];
  return `${missing.length||showSatisfied?`<div class="condition-list">${missing.length?missing.map(t=>`<span class="tag">${esc(t)}</span>`).join(''):'<span class="tag ready-tag">当前条件满足</span>'}</div>`:''}${r.task&&!options().maxProgress?`<div class="execution-task"><label class="tool-line"><input type="checkbox" data-task-complete="${r.task}" ${options().completedTasks.includes(r.task)?'checked':''}>已完成 ${esc(task?.name||'解锁任务')}</label><a class="source-link" href="https://tarkov.dev/task/${r.task}" target="_blank" rel="noreferrer">查看任务 ↗</a></div>`:''}`;
}
function flipExecution(r){
  const ready=r.execution?.executable===true,missing=r.execution?.missing||[];
  const stateLabel=ready?'条件已满足':missing.length&&missing.every(x=>x==='待估值')?'待估值':'条件未满足';
  return `<section class="trade-execution" aria-label="交易条件"><div class="trade-execution-heading"><h3>交易条件</h3><span class="execution-state ${ready?'ready':'pending'}">${icon(ready?'check':'info')}${stateLabel}</span></div>
    <div class="trade-route"><div class="route-step"><span class="route-step-icon">${icon(r.isBarter?'box':'backpack')}</span><span><small>准备</small><strong>${r.isBarter?'兑换材料':'采购资金'}</strong></span></div>${icon('chevron','route-arrow')}<div class="route-step"><span><strong>${esc(r.trader?.name||'未知商人')}</strong><small>${Number.isFinite(r.level)?`${loyaltyBadge(r.level,r.trader)} · `:''}${r.isBarter?'兑换':'直购'} ×${fmt(r.count)}</small></span></div>${icon('chevron','route-arrow')}<div class="route-step"><span><strong>${esc(r.channel)}</strong><small>出售 ×${fmt(r.count)}</small></span></div></div>
    ${Number.isFinite(r.limit)&&r.limit>0?`<div class="trade-limit"><span>每轮限购</span><b>${fmt(r.limit)}</b></div>`:''}${executionConditions(r,false)}</section>`;
}
function acquisitionConditions(value){
  const traderNames=new Set(['商人',...Object.values(data.traders).map(trader=>trader.name)]);
  // The model combines local and recursive strings. Project only known local
  // forms; eligibility and accumulated source limits remain model decisions.
  const missing=(Array.isArray(value.missing)?value.missing:[]).filter(text=>{
    if(typeof text!=='string')return false;
    const level=text.match(/^(.+) LL\d+$/);
    return text==='活动物品未启用'||text==='版本资格待确认'||/^跳蚤需要角色等级 \d+$/.test(text)||
      /^任务待完成：/.test(text)||/^超过已知每轮限购 \d+ (件|次兑换)$/.test(text)||Boolean(level&&traderNames.has(level[1]));
  });
  return missing.length?`<ul class="acquisition-conditions">${[...new Set(missing)].map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`:value.eligible===false?'<p class="acquisition-unavailable">条件未满足</p>':'';
}
function acquisitionMaterials(materials){
  if(!Array.isArray(materials)||!materials.length)return '';
  return `<div class="acquisition-materials">${materials.map(m=>{
    const item=data.items[m.itemId];
    const source=[m.sourceLabel,Number.isFinite(m.unitCost)?'单价 '+rub(m.unitCost):''].filter(Boolean).join(' · ');
    return `<div class="acquisition-material"><button type="button" class="acquisition-material-link" data-open="${esc(m.itemId)}" data-detail-mode="buy"${item?'':' disabled'}>${image(item?.image,'')}<span><strong>${esc(item?.name||'物品')} ×${fmt(m.count)}</strong>${source?`<small>${esc(source)}</small>`:''}</span><b>${rub(m.cost)}</b>${icon('chevron')}</button></div>`;
  }).join('')}</div>`;
}
function acquisitionMarkup(r){
  const acquisition=collectAcquisitionRoutes(data,r.item.id,{...options(),onlyExecutable:false});
  const routes=(acquisition.routes||[]).filter(route=>Number.isFinite(route.cost)&&!route.incomplete).sort((a,b)=>Number(b.eligible===true)-Number(a.eligible===true)||Number(b.id===acquisition.bestRouteId)-Number(a.id===acquisition.bestRouteId)||a.cost-b.cost||a.id.localeCompare(b.id));
  return `<div class="acquisition-routes">${routes.map(route=>{
    const quantity=Number.isFinite(route.receivedCount)&&route.receivedCount>1;
    const facts=[quantity?'获得 '+fmt(route.receivedCount)+' 件':'',quantity&&Number.isFinite(route.unitCost)?'单价 '+rub(route.unitCost):'',Number.isFinite(route.buyLimit)?'限购 '+fmt(route.buyLimit):''].filter(Boolean);
    return `<article class="acquisition-route${route.id===acquisition.bestRouteId?' chosen':''}" data-route-id="${esc(route.id)}"><div class="acquisition-route-heading"><h3>${esc(route.label)}</h3><strong>${rub(route.cost)}</strong></div>${facts.length?`<p class="acquisition-quantity">${facts.map(esc).join(' · ')}</p>`:''}${acquisitionConditions(route)}${acquisitionMaterials(route.materials)}</article>`;
  }).join('')||'<p class="acquisition-empty">暂无价格</p>'}</div>`;
}
function tradeCostMarkup(r){
  const flip=r.kind==='flip',craft=r.kind==='craft',chargedFee=r.channel==='跳蚤'?r.fee:0;
  const gross=craft?(r.channel==='跳蚤'?r.item.price*r.count:r.traderNet):null;
  const totalCost=craft&&Number.isFinite(r.purchase)&&Number.isFinite(chargedFee)?r.purchase+chargedFee:null;
  const materialRows=(r.recipe||[]).map(m=>{
    const source=m.tool?'可复用工具':[m.source,Number.isFinite(m.unitCost)?'单价 '+rub(m.unitCost):''].filter(Boolean).join(' · ');
    return `<button class="cost-material" data-open="${esc(m.item.id)}">${image(m.item.image)}<span class="cost-material-name"><strong>${esc(m.item.name)} <em>×${fmt(m.count)}</em></strong>${source?`<small>${esc(source)}</small>`:''}</span><span class="cost-material-value"><b>${rub(m.tool?m.capital:m.cost)}</b>${m.tool?'<small>首购另计</small>':''}</span>${icon('chevron')}</button>`;
  }).join('');
  const costs=flip?`<span>${r.isBarter?'材料成本':'成本'}/件<b>${rub(r.unitPurchase)}</b></span><span class="cost-breakdown">跳蚤手续费/件<b>${rub(r.unitFee)}</b></span>`:`<span>收入/批<b>${rub(gross)}</b></span><span>成本/批<b>${rub(totalCost)}</b></span><span class="cost-breakdown">材料成本/批<b>${rub(r.purchase)}</b></span><span class="cost-breakdown">跳蚤手续费/批<b>${rub(chargedFee)}</b></span>`;
  const materialAverage=r.isBarter&&Number.isFinite(r.singleMaterialCount)&&r.singleMaterialCount>0?`<span class="cost-breakdown">材料不亏均价<b>${rub(r.breakEvenMaterialUnitPrice)}</b></span>`:'';
  return `<section class="detail-section"><h3>成本与材料${r.isBarter?'参考':''}${r.isBarter?`<span class="cost-output">每次产出 ×${fmt(r.count)}</span>`:''}</h3><div class="purchase-detail"><div class="trade-summary">${costs}${materialAverage}</div>${materialRows?`<div class="cost-materials">${materialRows}</div>`:''}</div></section>`;
}
function detailMarkup(r){
  const i=r.item,loot=r.kind==='loot',craft=r.kind==='craft',flip=r.kind==='flip',s=signal(r),profit=flip?r.unitProfit:r.profit;
  const quotes=[Number.isFinite(i.price)?`<span>跳蚤最低价<b>${rub(i.price)}</b></span>`:'',Number.isFinite(i.average)?`<span>24h均价<b>${rub(i.average)}</b></span>`:'',Number.isFinite(i.offers)?`<span class="quote-count">${fmt(i.offers)} 条报价</span>`:''].join('');
  const sell=detailMode==='sell'?`<div class="detail-metrics ${loot?'':'profit-focus'}"><div class="detail-metric"><small>${loot?'利润/件':craft?'利润/批':'利润/件'}</small><strong class="${!loot&&profit<0?'negative':''}">${rub(loot?r.net:profit)}</strong></div>${loot?`<div class="detail-metric"><small>利润/格</small><strong>${rub(r.slotValue)}</strong></div>`:flip?`<div class="detail-metric"><small>倒货比</small><strong>${percent(r.roi)}</strong></div>`:''}</div>
  ${flip?flipExecution(r):''}
  ${craft?`<section class="detail-section"><h3>制作条件</h3><div class="execution-detail"><div class="execution-overview"><strong>${esc(r.station?.name||'设施')} Lv.${r.level}</strong><span>产出 ×${r.count}</span></div><div class="craft-reference"><span>用时 <b>${duration(r.seconds)}</b></span><span>时薪 <b>${sign(r.hourly)}</b></span></div>${executionConditions(r)}</div></section>`:''}
  ${loot?channelComparison(r):tradeCostMarkup(r)}
  <section class="detail-section detail-market"><h3>行情走势<div class="chart-controls"><button data-days="7" class="${chartDays===7?'active':''}">7日</button><button data-days="30" class="${chartDays===30?'active':''}">30日</button></div></h3><div class="market-evidence">${quotes?`<div class="quote-reference">${quotes}</div>`:''}${Number.isFinite(Date.parse(i.scan))?`<p class="detail-quote-time">${quoteTime(i.scan)}</p>`:''}<div id="history-content"></div></div></section>
  ${relatedRoutes(r)}`:'';
  return `<div class="detail-identity"><div class="item-picture">${image(i.art||i.image,i.name,'',i.image)}</div><div><h2 id="detail-title">${esc(i.name)}</h2><div class="item-category">${esc(CATEGORIES[i.category])} · ${esc(MARKETS[state.market])}${loot?` · ${i.width} × ${i.height} 格`:''}</div><div class="item-category">${detailMode==='sell'?tags(r,s):r.banned||i.types.includes('noFlea')?'<span class="tag banned-tag">跳蚤禁售</span>':''}</div></div></div>
  <div class="detail-actions">${detailTrail.length?'<button id="detail-back">← 返回</button>':''}<button data-favorite="${i.id}" aria-pressed="${state.favorites[state.market].includes(i.id)}">${icon('star')}${state.favorites[state.market].includes(i.id)?'已收藏':'收藏'}</button><button id="share-item">${icon('copy')}复制链接</button></div>
  <div id="detail-panel-sell" role="tabpanel" aria-labelledby="detail-tab-sell"${detailMode==='sell'?'':' hidden'}>${sell}</div><div id="detail-panel-buy" role="tabpanel" aria-labelledby="detail-tab-buy"${detailMode==='buy'?'':' hidden'}>${detailMode==='buy'?acquisitionMarkup(r):''}</div>
  ${commentThreadMarkup(i,state.market)}
  <div class="detail-source"><a class="source-link" href="https://tarkov.dev/item/${encodeURIComponent(i.slug)}?gameMode=${state.market}" target="_blank" rel="noreferrer">物品资料 ↗</a></div>`;
}
function renderDetailContent(r){
  const root=$('#detail-content'),template=document.createElement('template');template.innerHTML=detailMarkup(r);
  const focus=root.contains(document.activeElement)?document.activeElement:null;
  const focusKey=focus?{id:focus.id,open:focus.dataset.open,favorite:focus.dataset.favorite,days:focus.dataset.days,summary:focus.tagName==='SUMMARY'?focus.parentElement.dataset.materialKey||'more-routes':null}:null;
  root.dataset.tone=detailMode==='sell'?opportunityTone(r,signal(r))||'neutral':'neutral';
  root.dataset.direction=detailMode;
  $$('[data-detail-tab]').forEach(tab=>{const selected=tab.dataset.detailTab===detailMode;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;});
  preserveImages(root,template.content);
  const previous=root.querySelector('[data-comment-thread]');
  const children=[...template.content.children].map(next=>previous&&next.dataset.commentThread===previous.dataset.commentThread&&next.dataset.commentMarket===previous.dataset.commentMarket?previous:next);
  if(previous&&children.includes(previous)){
    // Keep the live comment form attached while its surrounding detail updates.
    children.forEach((next,index)=>{const old=root.children[index];if(old===next)return;if(old&&old!==previous)old.replaceWith(next);else root.insertBefore(next,old||null);});
    while(root.children.length>children.length)root.lastElementChild.remove();
  }else reconcileChildren(root,children);
  mountComments(root.querySelector('[data-comment-thread]'),account);
  if(focusKey&&!focus.isConnected){
    const replacement=[...root.querySelectorAll('button,input,summary,[tabindex]')].find(el=>
      (focusKey.id&&el.id===focusKey.id)||(focusKey.open&&el.dataset.open===focusKey.open)||
      (focusKey.favorite&&el.dataset.favorite===focusKey.favorite)||(focusKey.days&&el.dataset.days===focusKey.days)||
      (focusKey.summary&&el.tagName==='SUMMARY'&&(el.parentElement.dataset.materialKey||'more-routes')===focusKey.summary));
    (replacement||$('#detail-tab-'+detailMode)).focus({preventScroll:true});
  }
}
async function loadDetailHistory(force=false){
  const request=++detailSequence;
  if(!detailRow||detailMode!=='sell'||detailRow.item.currencyOnly||!$('#detail-dialog').open){historyCache.cancel();activeHistoryKey=null;return;}
  const r=detailRow,market=state.market,key=market+':'+(r.item.valuationId||r.item.id);
  if(force||activeHistoryKey!==key)historyCache.cancel();
  activeHistoryKey=key;
  const current=()=>request===detailSequence&&market===state.market&&detailRow?.id===r.id&&detailMode==='sell'&&$('#detail-dialog').open;
  try{await getHistory(r.item,market,force);if(current())historyDetail();}catch(error){if(current()&&historyFor(r.item)?.points){historyDetail();return;}if(current()&&$('#history-content'))$('#history-content').innerHTML=`<p>${/404/.test(error.message)?'上游暂未提供该物品的价格历史。':'历史暂不可用：'+esc(error.message)}</p>`;}
}
function switchDetailMode(mode){
  if(!detailRow||!['buy','sell'].includes(mode)||mode===detailMode)return;
  const root=$('#detail-content');detailScroll[detailMode]=root.scrollTop;
  detailMode=mode;renderDetailContent(detailRow);historyDetail();root.scrollTop=detailScroll[mode];
  motion.play($('#detail-panel-'+mode),[{opacity:0},{opacity:1}],{duration:250,easing:'ease-out'});
  loadDetailHistory();
}
async function openDetail(id,remember=true,source=document.activeElement,mode='sell'){
  const r=catalogById.get(id)||Object.values(rows).flat().find(r=>r.id===id);if(!r)return;
  if(remember&&$('#detail-dialog').open&&detailRow&&detailRow.id!==id)detailTrail.push({id:detailRow.id,mode:detailMode,scroll:$('#detail-content').scrollTop});
  detailRow=r;detailMode=mode==='buy'?'buy':'sell';detailScroll={sell:0,buy:0};detailSequence++;
  const wasOpen=$('#detail-dialog').open;
  renderDetailContent(r);
  if(!wasOpen)motion.open($('#detail-dialog'),source);
  else {motion.swap($('#detail-content'),!remember);($('#detail-back')||$('#detail-dialog [data-close]')).focus({preventScroll:true});}
  $('#detail-content').scrollTop=0;historyDetail();
  await loadDetailHistory();
}
function closePanel(dialog,value='cancel'){
  return motion.close(dialog,value);
}
function settingsTab(key){
  $$('[data-settings-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.settingsTab===key)));
  $$('[data-settings-panel]').forEach(p=>p.hidden=p.dataset.settingsPanel!==key);$('.settings-scroll').scrollTop=0;
  if($('#settings').open)motion.swap($(`[data-settings-panel="${key}"]`));
}
function taskSelectionSummary(){
  const all=$$('[data-task]'),count=all.filter(e=>e.checked).length;
  $('#tasks-all').checked=all.length>0&&count===all.length;$('#tasks-all').indeterminate=count>0&&count<all.length;$('#task-count').textContent=`${count} / ${all.length}`;
}
function renderProfileInputs(p){
  $('#player-level').value=p.playerLevel||79;
  const selectLevels=(current,max)=>Array.from({length:max+1},(_,n)=>`<option value="${n}" ${n===max?'data-max aria-label="最高忠诚度"':''} ${current===n?'selected':''}>${n===max?'👑':n?'LL '+n:'未解锁'}</option>`).join('');
  $('#station-settings').innerHTML=productionStations(data).map(st=>`<div class="station-setting"><label class="station-identity"><input type="checkbox" data-production="${st.id}" aria-label="${esc(st.name)}参与推荐" ${p.excludedStations.includes(st.id)?'':'checked'}>${image(st.image)}<span>${esc(st.name)}</span></label><select data-station="${st.id}" aria-label="${esc(st.name)}等级">${Array.from({length:stationMaxLevel(st,data)+1},(_,n)=>`<option value="${n}" ${p.stationLevels[st.id]===n?'selected':''}>${n?`Lv.${n}`:'未建造'}</option>`).join('')}</select></div>`).join('');
  $('#trader-settings').innerHTML=tradingTraders(data).map(t=>`<label><span>${image(t.image)}${esc(t.name)}</span><span class="trader-level-picker"><select data-trader="${t.id}" aria-label="${esc(t.name)}忠诚度">${selectLevels(p.traderLevels[t.id]||0,traderMaxLevel(t))}</select><span class="max-loyalty-icon" aria-hidden="true">${icon('crown','loyalty-crown')}</span></span></label>`).join('');
  $('#task-settings').innerHTML=profileTaskIds(data).sort((a,b)=>(data.tasks?.[a]?.name||a).localeCompare(data.tasks?.[b]?.name||b,'zh-CN')).map(id=>`<label data-task-label><input type="checkbox" data-task="${id}" ${p.completedTasks.includes(id)?'checked':''}><span>${esc(data.tasks?.[id]?.name||id)}</span></label>`).join('');
  $('#task-search').value='';$('#tasks-empty').hidden=true;taskSelectionSummary();
}
function profileFromForm(){
  return resolveTradingProfile({...state.profiles[state.market],maxProgress:false,progressConfigured:true,
    playerLevel:Number($('#player-level').value),
    traderLevels:{...state.profiles[state.market].traderLevels,...Object.fromEntries($$('[data-trader]').map(e=>[e.dataset.trader,Number(e.value)]))},
    stationLevels:{...state.profiles[state.market].stationLevels,...Object.fromEntries($$('[data-station]').map(e=>[e.dataset.station,Number(e.value)]))},
    excludedStations:$$('[data-production]').filter(e=>!e.checked).map(e=>e.dataset.production),
    completedTasks:$$('[data-task]').filter(e=>e.checked).map(e=>e.dataset.task)},data);
}
function showSettings(){
  if(!data){toast('行情加载后即可配置角色条件。');return;}
  $('#profile-market').textContent=MARKETS[state.market];renderProfileInputs(state.profiles[state.market]);settingsTab('stations');motion.open($('#settings'));
}
function toggleFavorite(id){const list=state.favorites[state.market],index=list.indexOf(id);if(index<0)list.push(id);else list.splice(index,1);persist();render(true);if(detailRow?.item.id===id){const button=$('#detail-content [data-favorite]');if(button)button.innerHTML=icon('star')+(index<0?'已收藏':'收藏');}toast(index<0?'已收藏；收藏页仍按价值排序。':'已取消收藏');}
function showFilters(){
  const c=criteria(),quick=inQuicklook(),mod=moduleForPage(state.page);
  $('#filters-title').textContent=quick?'跑刀速览筛选':'筛选条件';
  $('#quicklook-filter-fields').hidden=!quick;$('#coarse-category-field').hidden=quick;
  $('#clear-filters').textContent=quick?'恢复默认':'清除筛选';
  if(quick){renderQuicklookTypeChoices(activeRunTypes(view()));$('#quicklook-ignore-flea-level').checked=view().ignoreFleaLevel;}
  for(const [id,key] of [['min-slot','minSlot'],['min-profit','minProfit'],['budget','budget'],['max-hours','maxHours']])$('#'+id).value=c[key]||'';
  $('#only-executable').checked=c.onlyExecutable||false;
  $('#min-profit').parentElement.firstChild.textContent=state.page==='flips'?'最低利润/件 · ₽':'最低利润/批 · ₽';
  $('#budget').parentElement.firstChild.textContent=state.page==='flips'?'进货预算/件 · ₽':'材料预算/批 · ₽';
  $('#flip-source').value=view().flipSource;
  $('#hide-low-offers').checked=view().hideLowOffers;
  $('#category').value=view().category;$('#include-events').checked=view().includeEvents;
  const stations=[...new Map(rows.crafts.filter(r=>r.station).map(r=>[r.station.id,r.station])).values()];
  $('#station-filter').innerHTML='<option value="all">全部设施</option>'+stations.map(st=>`<option value="${esc(st.id)}">${esc(st.name)}</option>`).join('');
  $('#station-filter').value=view().station;
  $$('[data-filter-for]').forEach(el=>el.hidden=el.dataset.filterFor==='trades'?!['flips','crafts'].includes(mod):el.dataset.filterFor!==mod);
  $('#min-slot-field').hidden=mod!=='loot'||quick;
  motion.open($('#filters'));
}
function exportSettings(){const blob=new Blob([JSON.stringify({version:4,...state},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='loot-radar-settings.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function importSettings(file){
  try{if(!file||file.size>512000)throw new Error('请选择小于500KB的设置文件');const p=JSON.parse(await file.text());if(![2,3,4].includes(p.version)||!p.profiles)throw new Error('不是本应用的设置备份');
    for(const m of Object.keys(MARKETS)){state.profiles[m]=normalizeProfile(p.profiles[m]);state.favorites[m]=safeIds(p.favorites?.[m]);state.workspaceViews[m]=Object.fromEntries(Object.entries(migrateWorkspaceViews(p,m)).map(([k,v])=>[k,safeView(v)]));state.views[m]=safeView(p.views?.[m]);}
    for(const m of Object.keys(MARKETS)){for(const v of Object.values(state.workspaceViews[m]))Object.assign(v,{includeEvents:state.views[m].includeEvents});}
    state.search=typeof p.search==='string'?p.search.slice(0,200):state.workspaceViews[state.market][state.page].search;
    state.density='standard';
    persist();syncControls();rebuild();render(true);closePanel($('#settings'),'cancel');toast('已导入角色条件、显示偏好与收藏。');
  }catch(error){toast('导入失败：'+error.message);}
}
// A completed external touch consumes its own click, before any target handlers.
// Pointer movement and native scrolling remain available to the browser.
let searchTap=null,searchDismissal=null,preserveSearchUntil=0,searchComposing=false,searchTimer;
const searchArea=$('#monitor-toolbar .search'),searchInput=$('#search');
document.addEventListener('pointerdown',event=>{
  searchTap=null;searchDismissal=null;
  if(event.pointerType!=='touch'||!event.isPrimary||document.activeElement!==searchInput||searchArea.contains(event.target))return;
  // Some browsers commit composition during pointerdown's default focus change.
  preserveSearchUntil=Date.now()+1400;
  searchTap={id:event.pointerId,x:event.clientX,y:event.clientY,at:Date.now(),target:event.target,path:event.composedPath()};
},{capture:true,passive:true});
document.addEventListener('pointermove',event=>{
  if(searchTap?.id===event.pointerId&&Math.hypot(event.clientX-searchTap.x,event.clientY-searchTap.y)>10)searchTap=null;
},{capture:true,passive:true});
document.addEventListener('pointercancel',()=>{searchTap=null;},{capture:true,passive:true});
document.addEventListener('scroll',event=>{
  if(searchTap&&event.target instanceof Element&&searchTap.path.includes(event.target))searchTap=null;
},{capture:true,passive:true});
document.addEventListener('pointerup',event=>{
  const tap=searchTap;searchTap=null;
  if(!tap||tap.id!==event.pointerId||Date.now()-tap.at>700||Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>10)return;
  searchDismissal={...tap,x:event.clientX,y:event.clientY,at:Date.now()};
  preserveSearchUntil=Date.now()+600;
  searchInput.blur();
  if(tap.path.includes(document.activeElement)&&!searchArea.contains(document.activeElement))document.activeElement.blur?.();
},{capture:true,passive:true});
document.addEventListener('click',event=>{
  const tap=searchDismissal;
  if(!tap||Date.now()-tap.at>1000){searchDismissal=null;return;}
  if(event.detail===0&&event.pointerType!=='touch')return;
  const samePointer=event.pointerType==='touch'&&event.pointerId===tap.id;
  const oldClick=(!event.pointerType||event.pointerType==='mouse')&&event.sourceCapabilities?.firesTouchEvents!==false&&
    Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=18&&
    (tap.target===event.target||tap.target.contains?.(event.target)||event.target.contains?.(tap.target));
  if(!samePointer&&!oldClick)return;
  searchDismissal=null;event.preventDefault();event.stopImmediatePropagation();
  if(event.composedPath().includes(document.activeElement)&&!searchArea.contains(document.activeElement))document.activeElement.blur?.();
},true);
document.addEventListener('keydown',()=>{searchTap=null;searchDismissal=null;},true);

document.addEventListener('click',event=>{
  const target=event.target.closest('button,[data-open],[data-retry]');
  if(!target)return;
  if(target.dataset.sellPage){sellCarousel?.move(Number(target.dataset.sellPage));return;}
  if(target.dataset.open){
    if(target.dataset.sellId){sellReturnId=target.dataset.sellId;sellViewPosition=sellPosition();}
    openDetail(target.dataset.open,true,target,target.dataset.detailMode||'sell');
  }
  if(target.id==='sell-toggle')toggleSellRecommendations();
  if(target.dataset.detailTab)switchDetailMode(target.dataset.detailTab);
  if(target.dataset.page)switchPage(target.dataset.page);
  if(target.id==='detail-back'&&detailTrail.length){const previous=detailTrail.pop();openDetail(previous.id,false,target,previous.mode);$('#detail-content').scrollTop=previous.scroll;}
  if(target.dataset.favorite){toggleFavorite(target.dataset.favorite);motion.favorite(target.dataset.favorite);}
  if(target.hasAttribute('data-open-settings'))showSettings();

  if(target.dataset.close)closePanel($('#'+target.dataset.close));
  if(target.dataset.settingsTab)settingsTab(target.dataset.settingsTab);
  if(target.dataset.clearFilter){const key=target.dataset.clearFilter,v=view();if(key==='events')allViews().forEach(x=>x.includeEvents=false);else if(['category','station','flipSource'].includes(key))v[key]='all';else if(key==='hideLowOffers')v.hideLowOffers=false;else view().criteria[key]=0;syncControls();rebuild();render();persist();}
  if(target.dataset.more){limit[target.dataset.more]+=40;render(true);}
  if(target.hasAttribute('data-reset'))resetCurrentFilters();
  if(target.hasAttribute('data-retry')){
    if(target.hasAttribute('data-boot'))return;
    event.preventDefault();
    if(!data&&!busy){clearTimeout(pollTimer);refresh();}
    return;
  }
  if(target.dataset.days){chartDays=Number(target.dataset.days);$$('[data-days]').forEach(b=>b.classList.toggle('active',Number(b.dataset.days)===chartDays));historyDetail();}
  if(target.dataset.quicklookView){view().quicklookView=target.dataset.quicklookView;view().quicklookViewRevision=RUN_VIEW_REVISION;animateNext=true;render();persist();}
  if(target.dataset.quicklookPreset){
    const v=view();
    Object.assign(v,toggleRunPreset(v,target.dataset.quicklookPreset));
    animateNext=true;render();persist();
  }
  if(target.dataset.quicklookSelect){const choice=target.dataset.quicklookSelect;$$('[data-quicklook-type]').forEach(el=>el.checked=choice==='all'||(choice==='default'&&DEFAULT_SCAVENGING_CATEGORIES.includes(el.dataset.quicklookType)));}
  if(target.dataset.filter){
    if(target.dataset.filter==='short'&&!supportsSurgeFilter(state.page))return;
    if(inQuicklook()&&target.dataset.filter==='favorites')return;
    view().filter=target.dataset.filter;animateNext=true;render();persist();
  }
  if(target.dataset.market&&target.dataset.market!==state.market){
    resetSellRecommendations();
    historyCache.cancel();refreshAbort?.abort();pollAbort?.abort();pollAbort=null;pollBusy=false;busy=false;clearTimeout(pollTimer);
    state.market=target.dataset.market;sequence++;detailSequence++;data=null;detailRow=null;detailTrail=[];detailMode='sell';historyBook={};ledger=null;ledgerRecovery.cancel();ledgerAbort?.abort();activeLedgerKey=null;signalCache.clear();pendingDashboard=null;receivedRevision=null;pollFailures=0;sellRecommendations=[];displayedOrders.clear();itemSignalCache.clear();
    catalogRows=[];catalogById=new Map();routeIndex=new Map();for(const p of PAGES)screenScroll[p]={list:0,cloud:0};
    signalsInfo={checked:0,total:0};limit={loot:40,flips:30,crafts:30};rows={loot:[],flips:[],crafts:[]};syncControls();loading();warning('');$('#pending').hidden=true;
    history.replaceState(null,'',`?market=${state.market}&view=${state.page}`);saveNavigation();persist();refresh();
  }
});
document.addEventListener('keydown',e=>{
  if((e.key==='Enter'||e.key===' ')&&e.target.matches('.card-main')){e.preventDefault();openDetail(e.target.dataset.open);}
  if(e.key==='/'&&!$('dialog[open]')&&!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)){e.preventDefault();$('#search').focus();}
  if(e.target.matches('[data-detail-tab]')&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
    e.preventDefault();const mode=e.key==='Home'?'sell':e.key==='End'?'buy':detailMode==='sell'?'buy':'sell';
    switchDetailMode(mode);$('#detail-tab-'+mode).focus({preventScroll:true});
  }
});
$('#detail-dialog').addEventListener('close',()=>{
  historyCache.cancel();const returnId=sellReturnId;sellReturnId=null;
  detailRow=null;detailTrail=[];detailMode='sell';detailSequence++;signalCache.clear();render(true);if(pendingDashboard)queueApply();
  if(returnId&&state.page==='items'&&sellExpanded)requestAnimationFrame(()=>{
    if(state.page!=='items'||!sellExpanded||$('dialog[open]'))return;
    const target=$$('#sell-track [data-sell-id]').find(el=>el.dataset.sellId===returnId);
    (target||$('#sell-track')||$('#sell-toggle'))?.focus({preventScroll:true});
  });
});
function scheduleSearch(){
  state.search=searchInput.value;limit={loot:40,flips:30,crafts:30};clearTimeout(searchTimer);
  if(searchComposing)return;
  searchTimer=setTimeout(()=>{searchTimer=null;render(Date.now()<preserveSearchUntil);persist();},100);
}
searchInput.addEventListener('focus',()=>{preserveSearchUntil=0;});
searchInput.addEventListener('compositionstart',()=>{searchComposing=true;clearTimeout(searchTimer);});
searchInput.addEventListener('compositionend',()=>{searchComposing=false;scheduleSearch();});
searchInput.addEventListener('input',e=>{if(e.isComposing)searchComposing=true;scheduleSearch();});
$('#search-clear').addEventListener('click',()=>{clearTimeout(searchTimer);searchComposing=false;state.search='';searchInput.value='';limit={loot:40,flips:30,crafts:30};render();persist();searchInput.focus({preventScroll:true});});
searchInput.addEventListener('keydown',e=>{if(!searchComposing&&!e.isComposing&&e.keyCode!==229&&e.key==='Escape'&&state.search){e.preventDefault();$('#search-clear').click();}});
$('#refresh').addEventListener('click',()=>refresh(Boolean(data)));$('#apply-pending').addEventListener('click',applyPending);
$('#flip-sort').addEventListener('change',e=>{view().flipSort=normalizeFlipSort(e.target.value);displayedOrders.delete('flips');animateNext=true;render(true);persist();});
$('#fullscreen').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{toast('当前窗口不支持全屏，可放大浏览器窗口。');}});
$('#settings-button').addEventListener('click',showSettings);$('#filter-button').addEventListener('click',showFilters);
$('#profile-form').addEventListener('submit',e=>{
  e.preventDefault();if(e.submitter?.value!=='save'){closePanel($('#settings'));return;}
  state.profiles[state.market]=profileFromForm();persist();rebuild();render(true);refreshOpenDetail();closePanel($('#settings'),'save');toast('已按你的条件重新计算');
});
$('#reset-progress').addEventListener('click',()=>renderProfileInputs(resolveTradingProfile(profileFromForm(),data,true)));
$('#stations-all').addEventListener('click',()=>$$('[data-production]').forEach(e=>e.checked=true));
$('#stations-max').addEventListener('click',()=>$$('[data-station]').forEach(e=>e.value=stationMaxLevel(data.stations[e.dataset.station],data)));
$('#traders-max').addEventListener('click',()=>$$('[data-trader]').forEach(e=>e.value=traderMaxLevel(data.traders[e.dataset.trader])));
$('#tasks-all').addEventListener('change',e=>{$$('[data-task]').forEach(t=>t.checked=e.target.checked);taskSelectionSummary();});
$('#task-settings').addEventListener('change',taskSelectionSummary);
$('#task-search').addEventListener('input',e=>{const q=e.target.value.trim().toLocaleLowerCase();$$('[data-task-label]').forEach(l=>l.hidden=!l.textContent.toLocaleLowerCase().includes(q));$('#tasks-empty').hidden=$$('[data-task-label]').some(l=>!l.hidden);});
$('#settings').addEventListener('close',()=>{if(pendingDashboard)queueApply();});
$('#filter-form').addEventListener('submit',e=>{
  e.preventDefault();if(e.submitter?.value!=='save'){closePanel($('#filters'));return;}
  allViews().forEach(v=>v.includeEvents=$('#include-events').checked);
  if(inQuicklook()){
    view().quicklookTypes=$$('[data-quicklook-type]').filter(el=>el.checked).map(el=>el.dataset.quicklookType);
    view().quicklookPreset=null;
    view().ignoreFleaLevel=$('#quicklook-ignore-flea-level').checked;
  }
  else view().category=$('#category').value;
  if(state.page==='crafts')view().station=$('#station-filter').value;
  if(state.page==='flips'){view().flipSource=normalizeFlipSource($('#flip-source').value);view().hideLowOffers=normalizeHideLowOffers($('#hide-low-offers').checked);}
  view().criteria={minSlot:inQuicklook()?0:Number($('#min-slot').value)||0,minProfit:Number($('#min-profit').value)||0,budget:Number($('#budget').value)||0,maxHours:Number($('#max-hours').value)||0,onlyExecutable:$('#only-executable').checked};
  animateNext=true;syncControls();rebuild();render();persist();closePanel($('#filters'),'save');
});
$('#clear-filters').addEventListener('click',()=>{allViews().forEach(v=>v.includeEvents=false);resetCurrentFilters();closePanel($('#filters'));});
$$('dialog').forEach(dialog=>{
  dialog.addEventListener('cancel',e=>{e.preventDefault();closePanel(dialog);});
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closePanel(dialog);});
});
$('#detail-content').addEventListener('change',e=>{
  const key='completedTasks',id=e.target.dataset.taskComplete;if(!id)return;
  const list=state.profiles[state.market][key];
  if(e.target.checked&&!list.includes(id))list.push(id);else if(!e.target.checked)state.profiles[state.market][key]=list.filter(x=>x!==id);
  persist();rebuild();render(true);refreshOpenDetail();
});
$('#detail-content').addEventListener('click',async e=>{if(e.target.closest('#share-item')&&detailRow){try{await navigator.clipboard.writeText(`${location.origin}/?market=${state.market}&view=items&item=${detailRow.item.id}`);toast('物品链接已复制');}catch{toast('复制不可用，可从地址栏分享网页。');}}});
$('#export-settings').addEventListener('click',exportSettings);$('#import-settings').addEventListener('click',()=>$('#import-file').click());$('#import-file').addEventListener('change',e=>importSettings(e.target.files[0]));

window.addEventListener('online',()=>{
  pollFailures=0;
  if(!document.hidden)pollMarket();
});
window.addEventListener('offline',()=>warning(data?'网络已离线，保留上次成功行情。':'网络已离线'));
document.addEventListener('visibilitychange',()=>{
  searchTap=null;searchDismissal=null;
  if(document.hidden){clearTimeout(pollTimer);pollAbort?.abort();return;}
  queueApply();pollMarket();
});
installImageRecovery();
sellCarousel=createRecommendationCarousel({getTrack:()=>$('#sell-track'),canRotate:()=>state.page==='items'&&sellExpanded&&!$('dialog[open]')});
if(params.get('view')!==state.page){params.set('view',state.page);history.replaceState(null,'',`?${params}`);}
for(const type of ['pointermove','pointerdown'])$('#detail-content').addEventListener(type,inspectChartPointer);
$('#detail-content').addEventListener('pointerout',e=>{if(e.pointerType==='mouse'&&e.target.closest('.history-chart')&&!e.relatedTarget?.closest?.('.history-chart')){$('#chart-tooltip')?.setAttribute('hidden','');$('#chart-cursor')?.setAttribute('hidden','');}});
$('#detail-content').addEventListener('focusin',e=>{if(e.target.matches('.history-chart'))showChartPoint(chartActive<0?chartSeries.length-1:chartActive);});
$('#detail-content').addEventListener('keydown',e=>{if(!e.target.matches('.history-chart')||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();showChartPoint(e.key==='Home'?0:e.key==='End'?chartSeries.length-1:chartActive+(e.key==='ArrowRight'?1:-1));});
new ResizeObserver(()=>{
  cancelAnimationFrame(quicklookResizeFrame);
  quicklookResizeFrame=requestAnimationFrame(()=>{if(inCloud()&&data&&visible.loot.length)renderQuicklook();});
}).observe($('#loot'));
icons();syncControls();saveNavigation();saveGuest();
account=createAccountUI({getSettings:accountSettings,applySettings:applyAccountSettings,getGuestSettings:guestSettings,saveGuest,toast,canRefresh:()=>!$('dialog[open]'),openDialog:dialog=>motion.open(dialog),closeDialog:closePanel,animatePane:root=>motion.swap(root)});
account.start();if(!document.hidden)refresh();
// Signal expiry remains independent of network backoff.
setInterval(()=>{if(!document.hidden)reassessCurrentTime();},SIGNAL_RECHECK_MS);
