export const MARKETS = { pve: 'PVE', regular: 'PVP 常规', 'pvp-season': 'PVP 赛季' };
export const CATEGORIES = {
  weapon: '武器', melee: '近战武器', mods: '武器配件', armor: '护甲 / 头盔', ammo: '弹药 / 投掷物',
  keys: '钥匙 / 门卡', medical: '医疗 / 针剂', food: '食物 / 饮料',
  barter: '交换品', gear: '背包 / 装备', containers: '容器', other: '其他'
};
export const FRESH_MS = 60 * 60 * 1000;
export const LONG_TERM_SLOT_MIN = 30000;
// Explicit, reviewable exclusions. This is not a complete source of spawn availability.
export const EVENT_IDS = new Set([
  '59ef13ca86f77445fd0e2483', '5a43943586f77416ad2f06e2', '5a43957686f7742a2c2f11b0',
  '5df8a6a186f77412640e2e80', '5df8a72c86f77412640e2e83', '5df8a77486f77412672a1e3f',
  '61b9e1aaef9a1b5d6a79899a', '634959225289190e5e773b3b', '655c67ab0d37ca5135388f4b',
  '674d91ce6e862d5a95059ed6', '674da9cf0cb4bcde7103c07b', '67586c61a0c49554ed0bb4a8',
  '6759af0f9c8a538dd70bfae6', '6936fe4a3f4d6dfa3900c33c',
  '68f119c6121d878a2303eee3', '68f11adfcd0babab2c0fb003',
  '6937ed118715e9fd1b0f286d', // Tangerine
  '67586b7e49c2fa592e0d8ed9', // Olivier salad box
  '67586bee39b1b82b0d0f9d06'  // Special 40-degree fuel
]);
export const EVENT_METADATA_VERSION = 2;
export const isEventItem = item => typeof item?.eventOnlyOverride==='boolean'?item.eventOnlyOverride:Boolean(item?.eventOnly || EVENT_IDS.has(item?.id));
// Upgrade cached classifications without invalidating financial history or refetching prices.
export function applyEventMetadata(data) {
  if(!data?.items || data.eventMetadataVersion===EVENT_METADATA_VERSION)return data;
  return {...data,eventMetadataVersion:EVENT_METADATA_VERSION,items:Object.fromEntries(Object.entries(data.items).map(([id,item])=>{
    const eventOnly=isEventItem(item);
    return [id,{...item,eventOnly,excluded:Boolean(item.excluded||eventOnly)}];
  }))};
}
export const CATEGORY_METADATA_VERSION = 2;
// Repair stored classifications without refetching quotes or resetting price history.
export function applyCategoryMetadata(data) {
  if(!data?.items || data.categoryMetadataVersion===CATEGORY_METADATA_VERSION)return data;
  return {...data,categoryMetadataVersion:CATEGORY_METADATA_VERSION,items:Object.fromEntries(Object.entries(data.items).map(([id,item])=>
    [id,item.category==='barter'&&item.types?.includes('container')?{...item,category:'containers'}:item]
  ))};
}
const CURRENCY_IDS = new Set(['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568', '5d235b4d86f7742e017bc88a']);
const positive = n => Number.isFinite(n) && n > 0;
const values = x => Array.isArray(x) ? x : Object.values(x || {});
export const MODEL_VERSION = '2026-10-26-v13';
export const SIGNAL_PROVENANCE_VERSION = 1;
export const SIGNAL_RULES = Object.freeze({
  quoteMaxAge:150*60000, observationWindow:90*60000, maxGap:30*60000,
  minSpan:30*60000, minScans:2, minOffers:10, minSampleSpacing:5*60000, maxRecentScans:256,
  historyObservationWindow:8*FRESH_MS, historyMaxGap:150*60000, historyMinSpan:FRESH_MS
});
export const TRADING_NAMES={prapor:'Prapor',therapist:'Therapist',fence:'Fence',skier:'Skier',peacekeeper:'Peacekeeper',mechanic:'Mechanic',ragman:'Ragman',jaeger:'Jaeger',ref:'Ref'};
export const tradingTraders=data=>values(data.traders).filter(t=>Object.hasOwn(TRADING_NAMES,t.slug));
export const productionStations=data=>values(data.stations).filter(s=>!['bitcoin-farm','cultist-circle'].includes(s.slug)&&(data.crafts||[]).some(c=>c.station===s.id&&positive(c.duration)));
export function normalizeProfile(input = {}) {
  if(!input || typeof input!=='object' || Array.isArray(input)) input={};
  const number = (value, min, max, fallback = null) => value === null || value === '' || value === undefined ? fallback : Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback;
  const levels = (map, max) => Object.fromEntries(Object.entries(map || {}).filter(([k]) => /^[a-z0-9-]{1,64}$/i.test(k)).map(([k,v]) => [k, number(v,0,max,0)]));
  return {
    maxProgress:input.maxProgress!==false,
    progressConfigured:input.progressConfigured===true,
    playerLevel:number(input.playerLevel,1,79), intelligence:input.maxProgress!==false?3:number(input.intelligence,0,3,3),
    management:number(input.management,0,51,0), fuelPerHour:0,
    traderLevels:levels(input.traderLevels,4), stationLevels:levels(input.stationLevels,10), stationFuel:levels(input.stationFuel,10000000),
    completedTasks:(Array.isArray(input.completedTasks)?input.completedTasks:[]).filter(x=>/^[0-9a-f]{24}$/.test(x)),
    excludedStations:(Array.isArray(input.excludedStations)?input.excludedStations:[]).filter(x=>/^[a-z0-9-]{1,64}$/i.test(x)),
    edition:typeof input.edition==='string'?input.edition:'',
    materialMode:input.materialMode==='owned'?'owned':'buy', onlyExecutable:input.onlyExecutable===true, includeEvents:input.includeEvents===true,
    stack:input.stack==='full'?'full':'single'
  };
}
export function stationMaxLevel(station,data) {
  return Number.isFinite(station.maxLevel)?station.maxLevel:Math.max(station.slug==='intelligence-center'?3:0,...(data.crafts||[]).filter(c=>c.station===station.id).map(c=>Number(c.level)||0));
}
export function traderMaxLevel(trader) { return Math.max(1,...(trader.levels||[]).map(l=>Number(l.level)||0)); }
export function profileTaskIds(data) {
  return [...new Set([...Object.keys(data.tasks||{}),...(data.barters||[]).map(r=>r.taskUnlock),...(data.crafts||[]).map(r=>r.taskUnlock),...values(data.items).flatMap(i=>(i.buy||[]).map(o=>o.taskUnlock))])].filter(id=>/^[0-9a-f]{24}$/.test(id||''));
}
// Materialize the full-progress default once. Subsequent user edits remain explicit.
export function resolvePlayerProfile(input,data,reset=false) {
  const p=normalizeProfile(input);
  if(reset || (!p.progressConfigured && p.maxProgress)) {
    p.playerLevel=reset?79:(p.playerLevel||79);
    p.stationLevels=Object.fromEntries(values(data.stations).map(s=>[s.id,stationMaxLevel(s,data)]));
    p.traderLevels=Object.fromEntries(values(data.traders).map(t=>[t.id,traderMaxLevel(t)]));
    p.completedTasks=profileTaskIds(data);
  }
  p.maxProgress=false;p.progressConfigured=true;p.stack='single';
  const intelligence=values(data.stations).find(s=>s.slug==='intelligence-center');
  if(intelligence && p.stationLevels[intelligence.id]!==undefined)p.intelligence=p.stationLevels[intelligence.id];
  return p;
}
export function hasFullProgress(profile,data) {
  if(profile.maxProgress)return true;
  return profile.playerLevel>=Math.max(data.flea?.minPlayerLevel||15,...values(data.items).map(i=>i.fleaLevel||0)) &&
    values(data.stations).every(s=>(profile.stationLevels?.[s.id]??-1)>=stationMaxLevel(s,data)) &&
    values(data.traders).every(t=>(profile.traderLevels?.[t.id]??-1)>=traderMaxLevel(t)) &&
    profileTaskIds(data).every(id=>profile.completedTasks?.includes(id));
}
export function resolveTradingProfile(input,data,reset=false) {
  const p=resolvePlayerProfile(input,data,reset);
  p.playerLevel=Math.floor(p.playerLevel||79);p.management=0;p.edition='';p.materialMode='buy';
  p.stationLevels=Object.fromEntries(values(data.stations).map(s=>{
    const max=stationMaxLevel(s,data);
    return [s.id,Math.min(max,Math.floor(p.stationLevels[s.id]??max))];
  }));
  const intelligence=values(data.stations).find(s=>s.slug==='intelligence-center');
  p.intelligence=intelligence?p.stationLevels[intelligence.id]:3;
  if(reset)p.excludedStations=[];
  return p;
}
export const SCAVENGING_CATEGORIES = {
  barter:'交换用品',food:'饮食',intelligence:'情报',ammoBox:'弹药包',medical:'医疗物品',
  weapon:'武器',melee:'近战武器',mods:'武器配件',armor:'护甲 / 头盔',ammo:'弹药 / 投掷物',
  keys:'钥匙 / 门卡',gear:'背包 / 装备',containers:'容器',poster:'海报',other:'其他'
};
export const DEFAULT_SCAVENGING_CATEGORIES = ['barter','food','intelligence'];
export const SCAVENGING_SELECTION_VERSION = 4;
export function normalizeScavengingCategories(selected) {
  return Array.isArray(selected)?[...new Set(selected.filter(k=>Object.hasOwn(SCAVENGING_CATEGORIES,k)))]:[...DEFAULT_SCAVENGING_CATEGORIES];
}
export function migrateScavengingCategories(selected, revision = 0) {
  const types=normalizeScavengingCategories(selected);
  const matches=keys=>types.length===keys.length&&keys.every(k=>types.includes(k));
  const previous=['barter','food','intelligence','ammoBox','medical'];
  // Update recognized old defaults once; preserve deliberate custom selections.
  if(revision<2&&(matches([...previous,'poster'])||(!revision&&matches(previous))))return [...DEFAULT_SCAVENGING_CATEGORIES];
  if(revision<3&&matches(['barter','food','intelligence','medical','poster']))return [...DEFAULT_SCAVENGING_CATEGORIES];
  if(revision<4&&matches(['barter','food','intelligence','medical']))return [...DEFAULT_SCAVENGING_CATEGORIES];
  return types;
}
// Disjoint browsing categories. Special equipment and maps stay outside quicklook.
export function scavengingCategory(item) {
  if((item.isPreset && !item.default) || item.currencyOnly) return null;
  const sourceCategories=item.sourceCategories||[];
  const special=sourceCategories.includes('5447e0e74bdc2d3c308b4567');
  const map=sourceCategories.includes('567849dd4bdc2d150f8b456e') || /(?:^|-)maps?(?:-|$)/i.test(item.slug||'') || /地图/.test(item.name||'');
  if(special||map)return null;
  if(item.types?.includes('ammoBox'))return 'ammoBox';
  if(item.types?.includes('poster'))return 'poster';
  if(sourceCategories.includes('5448ecbe4bdc2d60728b4568') || item.types?.includes('intelligence') ||
    (['barter','other'].includes(item.category)&&/情报|intelligence/i.test([item.name,item.english,item.slug].join(' '))))return 'intelligence';
  return Object.hasOwn(SCAVENGING_CATEGORIES,item.category)?item.category:'other';
}
export function isScavengingItem(item, selected = DEFAULT_SCAVENGING_CATEGORIES) {
  const category=scavengingCategory(item);
  return category!==null&&selected.includes(category);
}
// A direct price lookup does not inherit the recommendation floor or preset.
export function matchesRunScope(row,{search='',quicklookTypes,minValue=30000}={}){
  return Boolean(search.trim())||Number.isFinite(row.slotValue)&&row.slotValue>=minValue&&isScavengingItem(row.item,quicklookTypes);
}
export function categoryOf(item, items = {}) {
  const basis = item.properties?.baseItem ? items[item.properties.baseItem] || item : item;
  const t = basis.types || [];
  if(basis.properties?.propertiesType==='ItemPropertiesMelee')return 'melee';
  if (t.includes('gun')) return 'weapon';
  if (t.some(s => ['armor', 'helmet', 'armorPlate'].includes(s))) return 'armor';
  if (t.some(s => ['ammo', 'ammoBox', 'grenade'].includes(s))) return 'ammo';
  if (t.includes('mods')) return 'mods';
  if (t.includes('keys')) return 'keys';
  if (t.some(s => ['meds', 'injectors'].includes(s))) return 'medical';
  if (t.includes('provisions')) return 'food';
  // Storage containers can also carry the generic barter tag upstream.
  if (t.includes('container')) return 'containers';
  if (t.includes('barter')) return 'barter';
  if (t.some(s => ['wearable', 'rig', 'backpack', 'headphones', 'glasses'].includes(s))) return 'gear';
  return 'other';
}
export function normalizeSnapshot(parts, market, fetchedAt = new Date().toISOString()) {
  const raw = parts.items.data;
  if (!raw?.items || !raw.fleaMarket) throw new Error('物品数据结构不完整');
  const zh = parts.items_zh?.data || {}, en = parts.items_en?.data || {};
  const label = (key, fallback) => zh[key] || en[key] || fallback || key;
  const items = {};
  for (const i of values(raw.items)) {
    const prop = i.properties || {};
    items[i.id] = {
      id: i.id, name: label(i.name, i.normalizedName), shortName: label(i.shortName, i.normalizedName),
      english: en[i.name] || i.normalizedName, slug: i.normalizedName, category: categoryOf(i, raw.items),
      image: i.iconLink, art: i.image512pxLink || i.baseImageLink || i.iconLink, url: i.link, wiki: i.wikiLink, types: i.types || [], sourceCategories:i.categories||[],
      width: i.width, height: i.height, stack: i.stackMaxSize || 1,
      basePrice: i.basePrice, price: i.lastLowPrice, average: i.avg24hPrice,
      low24: i.low24hPrice, high24: i.high24hPrice, change48: i.changeLast48hPercent,
      offers: i.lastOfferCount, scan: i.lastScan, updated: i.updated,
      fleaLevel: Math.max(raw.fleaMarket.minPlayerLevel || 0, i.minLevelForFlea || 0),
      defaultPreset: prop.defaultPreset, baseItem: prop.baseItem, default: prop.default,
      isPreset: (i.types || []).includes('preset'), uses: prop.uses,
      containsItems:(i.containsItems||[]).map(c=>({item:c.item,count:c.count})),
      maxDurability: prop.maxDurability, units: prop.units,
      buy: i.buyFromTrader || [], sell: i.sellToTrader || [],
      eventOnly:EVENT_IDS.has(i.id), currencyOnly:CURRENCY_IDS.has(i.id),
      excluded: EVENT_IDS.has(i.id) || CURRENCY_IDS.has(i.id)
    };
  }
  const traders = {};
  for (const t of values(parts.traders.data)) {
    traders[t.id] = { id: t.id, name: TRADING_NAMES[t.normalizedName] || t.normalizedName, slug:t.normalizedName, image: t.imageLink, resetTime: t.resetTime, levels:t.levels };
  }
  const names = {
    workbench: '工作台', medstation: '医疗站', lavatory: '洗手间', 'nutrition-unit': '营养部',
    'intelligence-center': '情报中心', 'booze-generator': '酿酒器', 'water-collector': '净水器',
    'bitcoin-farm': '比特币矿场', 'christmas-tree': '圣诞树', 'cultist-circle': '邪教徒法阵',
    library:'图书馆',gym:'健身房','shooting-range':'靶场','scav-case':'Scav宝箱','gear-rack':'装备架',
    heating:'供暖',generator:'发电机',vents:'通风',security:'安全门',stash:'仓库','rest-space':'休息区',
    illumination:'照明','hall-of-fame':'荣誉大厅','air-filtering-unit':'空气过滤器','solar-power':'太阳能',
    'defective-wall':'破损的墙','weapon-rack':'武器架'
  };
  const stations = {};
  for (const s of values(parts.hideout.data)) {
    stations[s.id] = { id: s.id, name: names[s.normalizedName] || s.normalizedName, slug: s.normalizedName, image: s.imageLink, maxLevel:Math.max(0,...(s.levels||[]).map(l=>l.level||0)) };
  }
  return {
    version: 2, profileMetadataVersion:2, imageVersion:1, categoryMetadataVersion:CATEGORY_METADATA_VERSION, eventMetadataVersion:EVENT_METADATA_VERSION, modelVersion:MODEL_VERSION, market, fetchedAt, source: 'https://json.tarkov.dev/' + market + '/items',
    rawCount: Object.keys(raw.items).length, flea: raw.fleaMarket, items, traders, stations,
    barters: parts.barters.data, crafts: parts.crafts.data, history: {},
    tasks:parts.tasks?.data || {}, taskNames:parts.tasks_zh?.data || {}
  };
}
export function fleaFee(base, price, flea, intelligence = 0, management = 0, count = 1) {
  if (!positive(base) || !positive(price) || !positive(count) ||
      !Number.isFinite(flea.sellOfferFeeRate) || !Number.isFinite(flea.sellRequirementFeeRate)) return null;
  let p0 = Math.log10(base / price), pr = Math.log10(price / base);
  if (price < base) p0 **= 1.08;
  else pr **= 1.08;
  const discount = intelligence >= 3 ? 1 - (.01 * management + 1) * .3 : 1;
  if (discount <= 0) return null;
  return Math.round((base * flea.sellOfferFeeRate * 4 ** p0 * count +
    price * flea.sellRequirementFeeRate * 4 ** pr * count) * discount);
}
// Ammo-box basePrice is the packaging alone. Count the contained rounds once,
// using handbook values, not flea quotes or the rounds' flea eligibility.
// Presets already include their components in basePrice and must not be summed.
export function feeBasePrice(item, data) {
  if (!item.types?.includes('ammoBox')) return positive(item.basePrice) ? item.basePrice : null;
  if (!Number.isFinite(item.basePrice) || item.basePrice < 0 || !item.containsItems?.length) return null;
  let total=item.basePrice;
  for(const content of item.containsItems){
    const round=data.items[typeof content.item==='string'?content.item:content.item?.id];
    if(!round || !positive(round.basePrice) || !positive(content.count))return null;
    total+=round.basePrice*content.count;
  }
  return positive(total)?total:null;
}
export const lowOfferCount = item => Number.isFinite(item.offers) && item.offers >= 0 && item.offers < 10;
export function isShortOpportunity(row, trend, now = Date.now()) { return isPriceOpportunity(row,trend,now); }
export function isPriceOpportunity(row, trend, now = Date.now()) {
  const scan=Date.parse(row.item?.scan),until=Date.parse(trend?.validUntil);
  // A delayed sale quote can fit the signal window. Delayed material costs
  // still disqualify a trade; its status can represent either source of delay.
  const delayedMaterials=row.recipe?.some(m=>{
    if(m.tool||!m.flea)return false;
    const materialScan=Date.parse(m.item?.scan);
    return m.status!=='可参考'||!Number.isFinite(materialScan)||materialScan>now+60000||now-materialScan>FRESH_MS;
  });
  return Boolean(trend?.short && trend.state==='confirmed' && positive(trend.extraNet) &&
    Number.isFinite(until) && now<=until && Number.isFinite(scan) && scan<=now+60000 &&
    now-scan<=SIGNAL_RULES.quoteMaxAge && scan===Date.parse(trend.quoteAt) && row.item.price===trend.currentPrice &&
    row.item.offers>=SIGNAL_RULES.minOffers && ['可参考','报价延迟'].includes(row.status) && !delayedMaterials && row.execution?.executable!==false &&
    (row.kind==='loot' ? row.channel==='跳蚤' && positive(row.fleaNet) : positive(row.profit)));
}
export function quoteStatus(i, data, options = {}, now = Date.now()) {
  if (!data.flea.enabled || i.types.includes('noFlea')) return '禁售';
  if (Number.isFinite(options.playerLevel) && options.playerLevel < Math.max(data.flea.minPlayerLevel||15,i.fleaLevel||0)) return '等级不足';
  if (!positive(i.price) || !Number.isFinite(Date.parse(i.scan))) return '无报价';
  const age = now - Date.parse(i.scan);
  if (age > (options.allowDelayed ? 6 * FRESH_MS : FRESH_MS)) return '报价过期';
  if (Date.parse(i.scan) > now + 60000) return '时间异常';
  if (!Number.isFinite(i.offers) || i.offers < 1) return '报价不足';
  if (positive(i.average) && (i.price > i.average * 3 || i.price < i.average * .25)) return '报价异常';
  return age > FRESH_MS ? '报价延迟' : '可参考';
}
export function sale(i, data, options = {}, count = 1, now = Date.now()) {
  const status = quoteStatus(i, data, options, now);
  // A level-locked quote can still be compared, but cannot be selected as a sale route.
  const referenceStatus = status==='等级不足' ? quoteStatus(i, data, {...options,playerLevel:undefined}, now) : status;
  const referenceFee = ['可参考', '报价延迟'].includes(referenceStatus) ? fleaFee(feeBasePrice(i,data), i.price, data.flea, options.intelligence || 0, options.management || 0, count) : null;
  const fleaReferenceNet = referenceFee === null ? null : i.price * count - referenceFee;
  const available = ['可参考', '报价延迟'].includes(status);
  const fee = available ? referenceFee : null;
  const fleaNet = available ? fleaReferenceNet : null;
  const vendor = i.sell.filter(x => positive(x.priceRUB)).sort((a, b) => b.priceRUB - a.priceRUB)[0];
  const traderNet = vendor ? vendor.priceRUB * count : null;
  const useFlea = fleaNet !== null && fleaNet > (traderNet ?? 0);
  return {
    status, fee, fleaNet, fleaReferenceNet, traderNet, vendor,
    net: useFlea ? fleaNet : traderNet,
    channel: useFlea ? '跳蚤' : vendor ? (data.traders[vendor.trader]?.name || '商人') : '无有效售价'
  };
}
export function collectLoot(data, options = {}, now = Date.now()) {
  const rows = [];
  for (const i of values(data.items)) {
    if (isExcluded(i,options) || !positive(i.width * i.height)) continue;
    if (i.isPreset && !i.default) continue;
    if (i.defaultPreset && data.items[i.defaultPreset]) continue;
    const count = options.stack === 'full' ? i.stack : 1;
    const s = sale(i, data, { ...options, allowDelayed: true }, count, now);
    if (!positive(s.net)) continue;
    rows.push({ id: i.id, item: i, ...s, count, slots: i.width * i.height, slotValue: s.net / (i.width * i.height), kind: 'loot' });
  }
  return rows.sort((a, b) => b.slotValue - a.slotValue || a.id.localeCompare(b.id));
}
// The catalog retains every source object, including items with no usable sale price.
// Display preferences filter these rows without removing anything from the snapshot.
export function collectCatalog(data, options = {}, now = Date.now()) {
  return values(data.items).map(i => {
    const count = options.stack === 'full' && positive(i.stack) ? i.stack : 1;
    const slots = positive(i.width) && positive(i.height) ? i.width * i.height : null;
    const s = sale(i, data, {...options, allowDelayed:true}, count, now);
    return {id:i.id, item:i, ...s, kind:'loot', catalog:true, count, slots,
      slotValue:slots !== null && Number.isFinite(s.net) ? s.net / slots : null,
      banned:!data.flea.enabled || i.types.includes('noFlea')};
  }).sort((a,b) => {
    if (a.slotValue === null || b.slotValue === null) {
      if (a.slotValue !== b.slotValue) return a.slotValue === null ? 1 : -1;
    } else if (a.slotValue !== b.slotValue) return b.slotValue - a.slotValue;
    return a.id.localeCompare(b.id);
  });
}
export function filterCatalog(rows, filters = {}, favorites = [], aliases = {}) {
  const terms = String(filters.search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const starred = new Set(favorites);
  return rows.filter(r => {
    const i = r.item;
    if (isEventItem(i) && !filters.includeEvents) return false;
    if (filters.category && filters.category !== 'all' && i.category !== filters.category) return false;
    if (filters.favoritesOnly && !starred.has(i.id)) return false;
    if (filters.availability === 'flea' && r.fleaNet === null) return false;
    if (filters.availability === 'banned' && !r.banned) return false;
    if (filters.availability === 'unpriced' && Number.isFinite(r.net)) return false;
    const text = [i.id,i.name,i.shortName,i.english,i.slug].join(' ').toLowerCase();
    // Known abbreviations match their alias or a full English token (GPU must not match Magpul).
    const words = new Set(text.split(/[^a-z0-9]+/));
    return terms.every(t => aliases[t] ? text.includes(aliases[t]) || words.has(t) : text.includes(t));
  });
}
export function isExcluded(item,options={}) {
  if(item.currencyOnly)return true;
  if(isEventItem(item))return !options.includeEvents;
  return Boolean(item.excluded);
}
function purchaseConditions(item,offer,data,options,flea=false) {
  const missing=[],full=options.maxProgress||(!options.progressConfigured&&options.maxProgress!==false&&!options.traderLevels);
  if(isEventItem(item)&&!options.includeEvents)missing.push('活动物品未启用');
  if(flea){
    const required=Math.max(data.flea.minPlayerLevel||15,item.fleaLevel||0);
    if(!full&&(!options.playerLevel||options.playerLevel<required))missing.push(`跳蚤需要角色等级 ${required}`);
  }else{
    const level=Math.max(1,Number(offer.minTraderLevel)||1);
    if(!sourceLevelAvailable(options.traderLevels,offer.trader,level,options))missing.push(`${data.traders[offer.trader]?.name||'商人'} LL${level}`);
    if(!full&&offer.taskUnlock&&!options.completedTasks?.includes(offer.taskUnlock))missing.push(`任务待完成：${data.tasks?.[offer.taskUnlock]?.name||offer.taskUnlock}`);
    if(offer.gameEditions?.length&&!offer.gameEditions.includes(options.edition))missing.push('版本资格待确认');
  }
  return missing;
}
const knownBuyLimit=value=>positive(value)?Math.floor(value):null;
const canonicalValue=value=>Array.isArray(value)?value.map(canonicalValue):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalValue(value[key])])):value;
function groupMaterialRequirements(reqs) {
  const groups=new Map();
  for(const req of reqs||[]){
    const attributes=canonicalValue(Object.fromEntries(Object.entries(req.attributes||{}).filter(([key,value])=>key!=='tool'||value))),
      key=JSON.stringify([req.item,attributes]),old=groups.get(key);
    groups.set(key,{...req,attributes,count:positive(req.count)&&(!old||positive(old.count))?req.count+(old?.count||0):null});
  }
  return [...groups.values()];
}
function combineFleaQuantities(groups) {
  const quantities=new Map();
  for(const group of groups)for(const entry of group||[]){
    if(positive(entry.count))quantities.set(entry.itemId,(quantities.get(entry.itemId)||0)+entry.count);
  }
  return [...quantities].map(([itemId,count])=>({itemId,count}));
}
function quoteCostMetadata(fleaQuantities=[],context=fleaQuantities) {
  const quantities=combineFleaQuantities([fleaQuantities]),totals=new Map(combineFleaQuantities([context]).map(q=>[q.itemId,q.count]));
  const bulkDepthUnknown=quantities.some(q=>(totals.get(q.itemId)??q.count)>1);
  return {costBasis:'quote-estimate',bulkDepthUnknown};
}
function directPurchases(item,data,options,now,need=1) {
  const routes=[];
  if(data.flea.enabled&&!item.types.includes('noFlea')){
    const status=quoteStatus(item,data,{...options,playerLevel:undefined,allowDelayed:options.allowDelayedTrades===true},now);
    const priced=['可参考','报价延迟'].includes(status),missing=purchaseConditions(item,{},data,options,true);
    routes.push({id:`flea-${item.id}`,itemId:item.id,kind:'flea',label:'跳蚤',cost:priced?item.price*need:null,unitCost:priced?item.price:null,
      outputCount:1,batches:need,receivedCount:need,eligible:missing.length===0,missing,quoteAt:priced?new Date(item.scan).toISOString():null,
      buyLimit:null,materials:[],incomplete:!priced,notes:priced?['未确认实际库存和报价深度']:['跳蚤'+status],usage:[],
      fleaQuantities:[{itemId:item.id,count:need}]});
  }
  for(const [index,offer] of (item.buy||[]).entries()){
    const missing=purchaseConditions(item,offer,data,options),limit=knownBuyLimit(offer.buyLimit),id=`buy-${item.id}-${index}`;
    if(limit!==null&&need>limit)missing.push(`超过已知每轮限购 ${limit} 件`);
    const priced=positive(offer.priceRUB)&&['RUB','USD','EUR'].includes(offer.currency),label=data.traders[offer.trader]?.name||'商人';
    routes.push({id,itemId:item.id,kind:'trader',label:`${label} 直购`,cost:priced?offer.priceRUB*need:null,unitCost:priced?offer.priceRUB:null,
      outputCount:1,batches:need,receivedCount:need,eligible:missing.length===0,missing,quoteAt:null,buyLimit:limit,materials:[],incomplete:!priced,
      notes:[...(priced?[]:['缺少可换算的商人报价']),...(limit===null?['每轮限购未知']:[]),'玩家本轮剩余限购与实际库存未知'],
      usage:[{id,count:need,limit,label}],fleaQuantities:[]});
  }
  return routes;
}
export function procurement(item, data, options = {}, now = Date.now(), need = 1) {
  if(!positive(need))return null;
  const route=directPurchases(item,data,options,now,need).filter(r=>r.eligible&&!r.incomplete).sort((a,b)=>a.cost-b.cost||a.id.localeCompare(b.id))[0];
  // Keep cost as a unit quote for existing callers; need only gates sources.
  return route?{cost:route.unitCost,source:route.label.replace(/ 直购$/,''),flea:route.kind==='flea',
    status:route.kind==='flea'?quoteStatus(item,data,{...options,allowDelayed:options.allowDelayedTrades===true},now):undefined,
    ...quoteCostMetadata(route.fleaQuantities)}:null;
}
const acquisitionIndexes=new WeakMap();
export const ACQUISITION_LIMITS=Object.freeze({nestedBarterDepth:3,expansions:192,materialPlans:8,choicesPerMaterial:8});
// Quantity-dependent routes are calculated per request. Only the immutable
// snapshot's barter index is cached, so profile/time changes cannot reuse costs.
export function collectAcquisitionRoutes(data,itemId,options={},now=Date.now()) {
  const result={itemId,market:data.market,requestedCount:1,bestRouteId:null,routes:[]};
  if(!data.items[itemId])return result;
  const profile={...resolveTradingProfile(options,data),edition:options.edition||'',materialMode:'buy',allowDelayedTrades:options.allowDelayedTrades!==false};
  let index=acquisitionIndexes.get(data);
  if(!index){
    index={routes:new Map(),sources:new Map()};
    const barters=data.barters||[],byId=new Map(barters.map(b=>[b.id,b]));
    const requirements=b=>JSON.stringify((b.requiredItems||[]).map(r=>[r.item,r.count,Object.entries(r.attributes||{}).sort()]).sort(([a],[b])=>a.localeCompare(b)));
    for(const b of barters){
      const id=b.offeredItem?.item;if(!index.routes.has(id))index.routes.set(id,[]);index.routes.get(id).push(b);
      const suffix='-'+id,derived=typeof b.id==='string'&&b.id.endsWith(suffix),original=derived?byId.get(b.id.slice(0,-suffix.length)):null;
      const box=original&&data.items[original.offeredItem?.item];
      const shared=original&&box?.types?.includes('ammoBox')&&box.containsItems?.some(c=>c.item===id)&&
        original.trader===b.trader&&original.minTraderLevel===b.minTraderLevel&&original.taskUnlock===b.taskUnlock&&
        original.buyLimit===b.buyLimit&&requirements(original)===requirements(b);
      index.sources.set(b.id,{id:shared?original.id:b.id,uncertain:derived&&!shared});
    }
    acquisitionIndexes.set(data,index);
  }
  let remaining=ACQUISITION_LIMITS.expansions;
  const distinct=a=>[...new Set(a)];
  const oldest=stamps=>stamps.filter(s=>Number.isFinite(Date.parse(s))).sort((a,b)=>Date.parse(a)-Date.parse(b))[0]||null;
  const combineUsage=groups=>{
    const merged=new Map();
    for(const group of groups)for(const use of group||[]){
      const old=merged.get(use.id);
      merged.set(use.id,{...use,count:use.count+(old?.count||0),limit:old?.limit!==null&&old?.limit!==undefined?old.limit:use.limit});
    }
    return [...merged.values()];
  };
  const withUsage=(route,used)=>{
    const exceeded=combineUsage([used,route.usage]).filter(u=>u.limit!==null&&u.count>u.limit).map(u=>`${u.label} 同一货源合计超过每轮限购 ${u.limit}`);
    return exceeded.length?{...route,eligible:false,missing:distinct([...route.missing,...exceeded])}:route;
  };
  const rank=(a,b)=>Number(b.eligible&&!b.incomplete)-Number(a.eligible&&!a.incomplete)||Number(a.incomplete)-Number(b.incomplete)||
    Number(b.eligible)-Number(a.eligible)||(a.cost??Infinity)-(b.cost??Infinity)||a.id.localeCompare(b.id);
  const enumerate=(id,required,depth,path,used=[])=>{
    const item=data.items[id],need=Math.ceil(required);
    if(!item||!positive(need))return [];
    const routes=directPurchases(item,data,profile,now,need).map(r=>withUsage(r,used)),nextPath=new Set([...path,id]);
    // A repeated item may terminate at a cash purchase; only further barter
    // expansion would form a cycle. Direct leaf purchases have no depth cost.
    if(path.has(id)||depth>ACQUISITION_LIMITS.nestedBarterDepth)return routes.sort(rank);
    for(const b of index.routes.get(id)||[]){
      const outputCount=positive(b.offeredItem.count)?b.offeredItem.count:null;
      const batches=outputCount?Math.ceil(need/outputCount):null,receivedCount=batches===null?null:batches*outputCount;
      const limit=knownBuyLimit(b.buyLimit),label=data.traders[b.trader]?.name||'商人';
      const missing=purchaseConditions(item,b,data,profile),notes=['按整批数量估算；不同路线剩余的材料未合并抵扣','仅比较已知且已估算的组合，可能还有更省的买法','玩家本轮剩余限购与实际库存未知'];
      if(limit===null)notes.push('每轮限购未知');
      // Upstream also exports unpacked ammo from one barter. Its buyLimit
      // remains the number of original transactions, not the output bullets.
      if(limit!==null&&batches>limit)missing.push(`超过已知每轮限购 ${limit} 次兑换`);
      const source=index.sources.get(b.id);
      if(source.uncertain){missing.push('弹药与原包装是否共用限购待确认');notes.push('未找到对应弹药包兑换，合计限购尚不明确');}
      const usage=[{id:`barter-${source.id}`,count:batches||0,limit,label}],groups=groupMaterialRequirements(b.requiredItems);
      const canExpand=depth<ACQUISITION_LIMITS.nestedBarterDepth&&remaining>0;
      if(canExpand)remaining--;
      else notes.push('更深的兑换步骤未计算，材料暂按跳蚤或商人直购比较');
      if(!groups.length)notes.push('缺少兑换材料清单');
      let plans=[{materials:[],usage,fleaQuantities:[],missing:[...missing],notes:[...notes],incomplete:outputCount===null||!groups.length,cost:0}];
      const planRank=(a,b)=>Number(b.missing.length===0&&!b.incomplete)-Number(a.missing.length===0&&!a.incomplete)||
        Number(a.incomplete)-Number(b.incomplete)||a.missing.length-b.missing.length||a.cost-b.cost||
        a.materials.map(m=>m.sourceId).join('|').localeCompare(b.materials.map(m=>m.sourceId).join('|'));
      for(const req of groups){
        const count=positive(req.count)&&batches!==null?req.count*batches:null,material=data.items[req.item];
        const constrained=Object.keys(req.attributes).length>0;
        const extraNotes=[];
        if(constrained)extraNotes.push('材料有等级、耐久或其他属性要求，缺少对应报价');
        if(nextPath.has(req.item))extraNotes.push('这项材料也出现在前面的步骤中，仅比较直接购买');
        if(!material)extraNotes.push('材料资料缺失');
        if(!positive(count))extraNotes.push('材料数量未知');
        const next=[];
        for(const plan of plans){
          const allocated=combineUsage([used,plan.usage]),directOnly=!canExpand||remaining<=0;let choices=[];
          if(material&&positive(count)&&!constrained){
            choices=canExpand&&remaining>0?enumerate(req.item,count,depth+1,nextPath,allocated):
              directPurchases(material,data,profile,now,Math.ceil(count)).map(r=>withUsage(r,allocated));
          }
          choices=choices.sort(rank).slice(0,ACQUISITION_LIMITS.choicesPerMaterial);
          if(!choices.length)choices=[null];
          for(const choice of choices){
            const materialNotes=distinct([...extraNotes,...(directOnly?['这项材料暂只比较跳蚤和商人直购']:[]),...(choice?.notes||[]),...(!choice?['材料采购支出未知']:[])]);
            const materialMissing=[...(choice?.missing||[]),...(material&&isEventItem(material)&&!profile.includeEvents?['活动物品未启用']:[])];
            next.push({materials:[...plan.materials,{itemId:req.item,count,unitCost:choice?.unitCost??null,cost:choice?.cost??null,
              sourceId:choice?.id||'',sourceLabel:choice?.label||'未知来源',quoteAt:choice?.quoteAt??null,receivedCount:choice?.receivedCount??null,
              eligible:choice?.eligible??false,missing:materialMissing,incomplete:choice?.incomplete??true,
              steps:choice?.kind==='barter'?[{...choice,usage:undefined}]:[],notes:materialNotes,fleaQuantities:choice?.fleaQuantities||[]}],
              usage:combineUsage([plan.usage,choice?.usage]),missing:distinct([...plan.missing,...materialMissing.map(s=>`${material?.name||req.item}：${s}`)]),
              fleaQuantities:combineFleaQuantities([plan.fleaQuantities,choice?.fleaQuantities]),
              notes:distinct([...plan.notes,...extraNotes.map(s=>`${material?.name||req.item}：${s}`)]),
              incomplete:plan.incomplete||!choice||choice.incomplete,cost:plan.cost+(choice?.cost??0)});
          }
        }
        // Keep alternate allocations until later requirements have been priced.
        // Thus a cheap early barter can yield to cash when it exhausts a source
        // that a later material needs. Beam/expansion limits bound synchronous work.
        plans=next.sort(planRank).slice(0,ACQUISITION_LIMITS.materialPlans);
      }
      const plan=plans.sort(planRank)[0],incomplete=plan.incomplete||!positive(plan.cost),cost=incomplete?null:plan.cost;
      const route={id:`barter-${b.id}`,itemId:id,kind:'barter',label:`${label} 兑换`,cost,
        unitCost:cost!==null&&receivedCount?cost/receivedCount:null,outputCount,batches,receivedCount,
        eligible:plan.missing.length===0,missing:plan.missing,quoteAt:oldest(plan.materials.map(m=>m.quoteAt)),buyLimit:limit,
        materials:plan.materials,incomplete,notes:plan.notes,usage:plan.usage,fleaQuantities:plan.fleaQuantities};
      routes.push(withUsage(route,used));
    }
    return routes.sort(rank);
  };
  const publicRoute=(route,context=route.fleaQuantities)=>{
    const {usage,fleaQuantities,...fields}=route;
    return {...fields,...quoteCostMetadata(fleaQuantities,context),materials:(route.materials||[]).map(material=>{
      const {fleaQuantities:materialQuantities,...materialFields}=material;
      return {...materialFields,...quoteCostMetadata(materialQuantities,context),steps:material.steps.map(step=>publicRoute(step,context))};
    })};
  };
  result.routes=enumerate(itemId,1,0,new Set()).map(route=>publicRoute(route));
  result.bestRouteId=result.routes.find(r=>r.eligible&&!r.incomplete&&positive(r.cost))?.id||null;
  return result;
}
function materials(reqs, data, options, now) {
  const result = [];
  for (const r of groupMaterialRequirements(reqs)) {
    const item = data.items[r.item];
    if (!item || isExcluded(item,options) || !positive(r.count)) return null;
    const attr = r.attributes || {};
    // Level-specific dogtags, functional assemblies, etc. need a state-aware quote.
    if (Object.keys(attr).some(k => k !== 'tool')) return null;
    const buy = procurement(item,data,options,now,attr.tool?1:r.count);
    if (attr.tool) { result.push({ ...r, item, tool: true, cost: 0, capital:buy?.cost ?? null, source:buy?.source }); continue; }
    const owned = options.materialMode==='owned' ? sale(item,data,{...options,allowDelayed:options.allowDelayedTrades===true},1,now) : null;
    const unitCost = owned ? owned.net : buy?.cost;
    if (!positive(unitCost)) return null;
    result.push({ ...r, item, tool: false, unitCost, cost: unitCost * r.count, source:owned?'已有材料可卖净值':buy.source, flea:owned?owned.channel==='跳蚤':buy.flea, status:owned?owned.status:buy.status });
  }
  const fleaQuantities=options.materialMode==='owned'?[]:result.filter(m=>!m.tool&&m.flea).map(m=>({itemId:m.item.id,count:m.count}));
  return result.map(material=>{
    const metadata=quoteCostMetadata(options.materialMode!=='owned'&&!material.tool&&material.flea?[{itemId:material.item.id,count:material.count}]:[],fleaQuantities);
    return {...material,...metadata};
  });
}
export function executionStatus(row, data, options = {}) {
  const missing = [];
  if(row.kind==='flip'&&!Number.isFinite(row.profit))missing.push('待估值');
  if (row.channel==='跳蚤') {
    if (!options.playerLevel) missing.push('角色等级未配置');
    else if (options.playerLevel < Math.max(data.flea.minPlayerLevel||15,row.item.fleaLevel||0)) missing.push('跳蚤等级不足');
  }
  if (!options.maxProgress && row.kind==='flip' && (options.traderLevels?.[row.trader?.id] ?? -1) < row.level) missing.push(`${row.trader?.name || '商人'} LL${row.level}`);
  if (!options.maxProgress && row.kind==='craft' && (options.stationLevels?.[row.station?.id] ?? -1) < row.level) missing.push(`${row.station?.name || '设施'} Lv.${row.level}`);
  if (!options.maxProgress && row.task && !options.completedTasks?.includes(row.task)) missing.push('任务待确认');
  if (row.editions?.length && !row.editions.includes(options.edition)) missing.push('版本资格待确认');
  if (!options.maxProgress && row.recipe?.some(m=>m.flea && (!options.playerLevel || options.playerLevel<m.item.fleaLevel))) missing.push('材料跳蚤等级待确认');
  return { executable:missing.length===0, missing };
}
function sourceLevelAvailable(levels,id,required,options) {
  // Unconfigured collection is the full catalog; explicit player conditions gate sources.
  if(options.maxProgress || (!levels && options.maxProgress!==false && !options.progressConfigured))return true;
  return (levels?.[id]??0)>=Math.max(1,Number(required)||1);
}
function flipAmounts(net,purchase) {
  const cost=positive(purchase)?purchase:null,profit=Number.isFinite(net)&&cost!==null?net-cost:null;
  const roi=profit!==null&&Number.isFinite(profit)?profit/cost:null;
  return {purchase:cost,profit:Number.isFinite(profit)?profit:null,roi:Number.isFinite(roi)?roi:null};
}
function flipUnitAmounts(row) {
  const unit=value=>positive(row.count)&&Number.isFinite(value)&&Number.isFinite(value/row.count)?value/row.count:null;
  const unitPurchase=unit(row.purchase),unitProfit=unit(row.profit),unitNet=unit(row.net);
  const chargedFee=row.channel==='跳蚤'?row.fee:Number.isFinite(row.net)?0:null,unitFee=unit(chargedFee);
  const roi=positive(unitPurchase)&&unitProfit!==null?unitProfit/unitPurchase:null,unitTotalCost=unitPurchase!==null&&unitFee!==null?unitPurchase+unitFee:null;
  return {unitPurchase,unitProfit,unitNet,unitFee,unitTotalCost:Number.isFinite(unitTotalCost)?unitTotalCost:null,roi:Number.isFinite(roi)?roi:null};
}
function barterMaterialCount(requirements) {
  const consumed=groupMaterialRequirements(requirements).filter(r=>!r.attributes.tool);
  return consumed.length===1&&positive(consumed[0].count)?consumed[0].count:null;
}
function breakEvenMaterials(row) {
  const total=Number.isFinite(row.net)?row.net:null,unit=total!==null&&positive(row.singleMaterialCount)?total/row.singleMaterialCount:null;
  return {breakEvenMaterialTotal:total,breakEvenMaterialUnitPrice:Number.isFinite(unit)?unit:null};
}
function barterMaterialConditions(requirements,data,options,now) {
  const missing=[];
  for(const req of groupMaterialRequirements(requirements)){
    const item=data.items[req.item],name=item?.name||req.item;
    if(!item){missing.push(`材料资料待确认：${name}`);continue;}
    if(!positive(req.count)){missing.push(`材料数量待确认：${name}`);continue;}
    if(Object.keys(req.attributes).some(key=>key!=='tool'))missing.push(`材料属性要求待确认：${name}`);
    if(req.attributes.tool||options.materialMode==='owned')continue;
    const routes=directPurchases(item,data,options,now,req.count);
    if(!routes.some(route=>route.eligible))missing.push(`材料采购条件未满足：${name}`);
  }
  return [...new Set(missing)];
}
export function collectFlips(data, options = {}, now = Date.now()) {
  const rows = [];
  if (data.flea.foundInRaidRequired) return rows;
  const add = (id, item, purchase, trader, level, limit, task, recipe, count = 1, editions = [], requirements = []) => {
    if(!sourceLevelAvailable(options.traderLevels,trader,level,options))return;
    // A trader preset is an acquisition route for the same weapon. Use its
    // standard complete-gun quote, not a stripped receiver or a rare build quote.
    // Attachment proceeds are deliberately excluded.
    if(item.isPreset&&item.category==='weapon'&&data.items[item.baseItem]){
      const base=data.items[item.baseItem];
      const standard=data.items[base.defaultPreset];
      if(standard){
        item={...item,...Object.fromEntries(['basePrice','price','average','low24','high24','offers','scan','updated','fleaLevel'].map(k=>[k,standard[k]])),
          types:[...new Set([...item.types,...base.types,...standard.types])],valuationId:standard.id,valuationName:base.name};
      }else{
        item={...item,basePrice:null,price:null,average:null,scan:null,offers:null,valuationId:base.id,valuationName:base.name};
      }
    }
    const tradeOptions={...options,allowDelayed:options.allowDelayedTrades===true};
    if (isExcluded(item,options)) return;
    const s=sale(item,data,tradeOptions,count,now);
    const useTrader=s.status==='等级不足'&&Number.isFinite(s.traderNet);
    const net=useTrader?s.traderNet:s.fleaNet;
    const amounts=flipAmounts(net,purchase),profit=amounts.profit;
    if(!options.includeUnavailable&&(!Number.isFinite(profit)||(!options.includeLosses&&!positive(profit))))return;
    const row={ id, market:data.market, kind: 'flip', item, ...s, channel:useTrader?s.channel:'跳蚤', net, count, ...amounts,
      trader: data.traders[trader] || { id:trader, name: '未知商人' }, level, limit, task, recipe, editions, isBarter:id.startsWith('barter-') };
    const fleaQuantities=options.materialMode==='owned'?[]:(recipe||[]).filter(m=>!m.tool&&m.flea).map(m=>({itemId:m.item.id,count:m.count}));
    Object.assign(row,quoteCostMetadata(fleaQuantities));
    if(row.isBarter){
      row.singleMaterialCount=barterMaterialCount(requirements);
      Object.assign(row,breakEvenMaterials(row));
    }
    Object.assign(row,flipUnitAmounts(row));
    row.eventOnly=Boolean(isEventItem(item)||recipe?.some(m=>isEventItem(m.item)));
    if(s.status==='可参考'&&recipe?.some(m=>!m.tool&&m.flea&&m.status==='报价延迟'))row.status='报价延迟';
    row.quoteAt=oldestQuote(row);
    row.execution=executionStatus(row,data,options);
    if(row.isBarter){
      row.execution.missing=[...new Set([...row.execution.missing,...barterMaterialConditions(requirements,data,options,now)])];
      row.execution.executable=row.execution.missing.length===0;
    }
    if (!options.onlyExecutable || row.execution.executable) rows.push(row);
  };
  for (const item of values(data.items)) {
    for (const [index, offer] of item.buy.entries()) {
      if (!positive(offer.priceRUB) || !['RUB', 'USD', 'EUR'].includes(offer.currency)) continue;
      add('buy-' + item.id + '-' + index, item, offer.priceRUB, offer.trader, offer.minTraderLevel, offer.buyLimit, offer.taskUnlock, null,1,offer.gameEditions || []);
    }
  }
  for (const b of data.barters || []) {
    const item = data.items[b.offeredItem?.item];
    if (!item) continue;
    if(!options.includeEvents&&(b.requiredItems||[]).some(m=>isEventItem(data.items[m.item])))continue;
    const recipe = materials(b.requiredItems, data, options, now);
    if (!recipe && !options.includeUnavailable) continue;
    const purchase = recipe?recipe.reduce((sum, r) => sum + r.cost, 0):null;
    if (positive(purchase)||options.includeUnavailable) add('barter-' + b.id, item, purchase, b.trader, b.minTraderLevel, b.buyLimit, b.taskUnlock, recipe, b.offeredItem.count,b.gameEditions || [],b.requiredItems);
  }
  return rows.sort((a,b)=>(b.unitProfit??-Infinity)-(a.unitProfit??-Infinity)||a.id.localeCompare(b.id));
}
export function collectCrafts(data, options = {}, now = Date.now()) {
  const rows = [];
  for (const c of data.crafts || []) {
    const item = data.items[c.productItem?.item], station = data.stations[c.station];
    if(options.excludedStations?.includes(c.station))continue;
    if(!sourceLevelAvailable(options.stationLevels,c.station,c.level,options))continue;
    if(['bitcoin-farm','cultist-circle'].includes(station?.slug))continue;
    if (!item || isExcluded(item,options) || !positive(c.duration) || (c.requiredQuestItems || []).length || (station?.slug === 'christmas-tree' && !options.includeEvents)) continue;
    const recipe = materials(c.requiredItems, data, options, now);
    if (!recipe) continue;
    const count = c.productItem.count;
    const s = sale(item, data, {...options,allowDelayed:options.allowDelayedTrades===true}, count, now);
    if (!positive(s.net)) continue;
    const purchase = recipe.reduce((sum, r) => sum + r.cost, 0), hours = c.duration / 3600;
    const margin = s.net - purchase;
    const fuel=0;
    const profit = margin;
    if (!Number.isFinite(profit) || (!options.includeLosses && !positive(profit))) continue;
    const row={ id: 'craft-' + c.id, kind: 'craft', item, ...s, count, purchase, recipe, margin, fuel,
      profit, hourly: profit / hours, hours, seconds: c.duration, station, level: c.level, task: c.taskUnlock, editions:c.gameEditions || [] };
    row.eventOnly=Boolean(isEventItem(item)||recipe.some(m=>isEventItem(m.item))||station?.slug==='christmas-tree');
    if(s.status==='可参考'&&recipe.some(m=>!m.tool&&m.flea&&m.status==='报价延迟'))row.status='报价延迟';
    row.quoteAt=oldestQuote(row);
    row.execution=executionStatus(row,data,options);
    if (!options.onlyExecutable || row.execution.executable) rows.push(row);
  }
  return rows.sort((a, b) => b.profit - a.profit || b.hourly - a.hourly || a.id.localeCompare(b.id));
}
function oldestQuote(row){
  const stamps=[row.channel==='跳蚤'||row.kind==='flip'?row.item.scan:null,...(row.recipe||[]).filter(m=>!m.tool&&m.flea).map(m=>m.item.scan)].filter(s=>Number.isFinite(Date.parse(s)));
  return stamps.sort((a,b)=>Date.parse(a)-Date.parse(b))[0] || row.item.scan;
}
const median = a => {
  const s = [...a].sort((x, y) => x - y); if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
export function historyPointSource(point){
  if(Object.hasOwn(point,'offerCountMin')||Object.hasOwn(point,'offerCountAvg'))return 0;
  if([0,1,2,3].includes(point.source))return point.source;
  return Object.hasOwn(point,'offerCount')?2:3;
}
function cleanHistory(points,item,now) {
  const current={priceMin:item.price,timestamp:Date.parse(item.scan),offerCount:item.offers};
  return [...new Map([...(points||[]),current].filter(p=>positive(p.priceMin)&&Number.isFinite(p.timestamp)&&p.timestamp<=now+60000)
    .map(p=>[p.timestamp,p])).values()].sort((a,b)=>a.timestamp-b.timestamp);
}
// Confirmation keeps distinct source scans, including failed observations which
// break a streak. Only the older baseline is thinned; fetch time is never a scan.
export function mergeRecentQuotes(recent,item,now=Date.now()) {
  // Provenance: 0 = baseline only, 1 = observed snapshot scan, 2 = an original
  // upstream history row, 3 = an unknown/conflicting historical observation.
  // Missing offer counts never become confirmation data.
  const current=[Date.parse(item.scan),item.price,item.offers,1],byScan=new Map();
  // Legacy two-column samples remain usable as >=3-offer baseline evidence,
  // but can never supply the >=10 offers required for confirmation.
  for(const source of [...(recent||[]),current]){
    const p=[source[0],source[1],source.length===2?3:source[2],[1,2,3].includes(source[3])?source[3]:0];
    if(!Number.isFinite(p[0])||p[0]<now-36*FRESH_MS||p[0]>now+60000)continue;
    const old=byScan.get(p[0]);
    // Unknown/conflicting evidence stays a barrier for this source timestamp,
    // including the current scan. The item's displayed quote is not changed.
    if(p[3]===3||old?.[3]===3||old&&old[3]&&p[3]&&(old[1]!==p[1]||old[2]!==p[2])){
      byScan.set(p[0],[p[0],null,null,3]);continue;
    }
    // A raw history row can certify the same observation already seen live.
    // Keep that certificate through later snapshot merges, counting it once.
    if(old&&[1,2].includes(old[3])&&[1,2].includes(p[3])&&(old[3]===2||p[3]===2)&&
      positive(p[1])&&Number.isFinite(p[2])&&old[1]===p[1]&&old[2]===p[2]){
      byScan.set(p[0],[p[0],p[1],p[2],2]);continue;
    }
    if(old?.[3]===1&&p[3]!==1||old?.[3]&&p[3]===0)continue;
    byScan.set(p[0],p);
  }
  const scans=[...byScan.values()].sort((a,b)=>a[0]-b[0]);
  const buckets=new Map();
  for(const p of scans)if(p[0]<now-SIGNAL_RULES.historyObservationWindow&&positive(p[1])&&p[2]>=3)buckets.set(Math.floor(p[0]/FRESH_MS),p);
  // A suffix preserves every intervening failure; truncation can only reduce
  // the available span, never join observations across a removed middle gap.
  const observations=scans.filter(p=>p[0]>=now-SIGNAL_RULES.historyObservationWindow).slice(-SIGNAL_RULES.maxRecentScans);
  return [...buckets.values(),...observations].sort((a,b)=>a[0]-b[0]);
}
// Price-only evidence: user-specific fees are still calculated on the device.
export function summarizeHistory(points,item,now=Date.now(),historyAt=now) {
  const day=86400000,clean=cleanHistory(points,item,now),completeDay=Math.floor(now/day)*day;
  const daily=new Map();
  for(const p of clean)if(p.timestamp>=completeDay-30*day&&p.timestamp<completeDay&&p.offerCount>=3){
    const k=Math.floor(p.timestamp/day);if(!daily.has(k))daily.set(k,[]);daily.get(k).push(p.priceMin);
  }
  return {version:5,historyVersion:5,provenanceVersion:SIGNAL_PROVENANCE_VERSION,at:Number.isFinite(historyAt)?historyAt:null,
    recent:mergeRecentQuotes((points||[]).map(p=>[p.timestamp,p.priceMin,p.offerCount,
      p.timestamp>=now-30*day?historyPointSource(p):0]),item,now),
    daily:[...daily].map(([date,prices])=>[date,median(prices)])};
}
export function analyzeHistorySummary(summary,item,data,options={},now=Date.now()) {
  summary=summary||{};
  const day=86400000,today=Math.floor(now/day),recent=mergeRecentQuotes(summary.recent,item,now);
  const daily=[...new Map((summary.daily||[]).filter(([date,price])=>date>=today-7&&date<today&&positive(price))).entries()];
  const weekly=daily.map(([,price])=>price).sort((a,b)=>a-b),base=median(weekly),days=weekly.length;
  const hourly=new Map();
  for(const [time,price,offers] of recent)if(time>=now-30*FRESH_MS&&time<=now-6*FRESH_MS&&positive(price)&&offers>=3){
    const key=Math.floor(time/FRESH_MS);if(!hourly.has(key))hourly.set(key,[]);hourly.get(key).push(price);
  }
  const hours=[...hourly.keys()].sort((a,b)=>a-b),dayPrices=[...hourly.values()].map(median).sort((a,b)=>a-b),priorDay=median(dayPrices);
  const change7=base?item.price/base-1:null,change24=priorDay?item.price/priorDay-1:null;
  const feeAt=price=>fleaFee(feeBasePrice(item,data),price,data.flea,options.intelligence||0,options.management||0);
  const fee=feeAt(item.price),currentNet=fee===null?null:item.price-fee;
  const traderFloor=Math.max(0,...(item.sell||[]).map(b=>positive(b.priceRUB)?b.priceRUB:0));
  const scan=Date.parse(item.scan),status=quoteStatus(item,data,{...options,allowDelayed:true},now);
  const fresh=Number.isFinite(scan)&&scan<=now+60000&&now-scan<=SIGNAL_RULES.quoteMaxAge;
  const validQuote=['可参考','报价延迟'].includes(status)&&fresh&&item.offers>=SIGNAL_RULES.minOffers&&!isExcluded(item,options);
  const windows=[
    {window:'7d',baseline:base,change:change7,prices:weekly,threshold:.15,exitThreshold:.10,netThreshold:.10,exitNetThreshold:.05,upperMargin:1,exitUpperMargin:1,
      covered:days>=3&&daily.some(([date])=>date>=today-2)},
    {window:'24h',baseline:priorDay,change:change24,prices:dayPrices,threshold:.30,exitThreshold:.20,netThreshold:.20,exitNetThreshold:.10,upperMargin:1.10,exitUpperMargin:1.03,
      covered:hours.length>=6&&hours.at(-1)-hours[0]>=12&&hours[0]*FRESH_MS<=now-18*FRESH_MS&&hours.at(-1)*FRESH_MS>=now-12*FRESH_MS}
  ];
  const confirmationModes=[
    {mode:'fast',window:SIGNAL_RULES.observationWindow,gap:SIGNAL_RULES.maxGap,span:SIGNAL_RULES.minSpan},
    {mode:'history',window:SIGNAL_RULES.historyObservationWindow,gap:SIGNAL_RULES.historyMaxGap,span:SIGNAL_RULES.historyMinSpan}
  ];
  const candidates=windows.flatMap(w=>{
    if(!w.covered||!validQuote||currentNet===null)return [];
    const baseFee=feeAt(w.baseline);if(baseFee===null)return [];
    const baseNet=Math.max(w.baseline-baseFee,traderFloor),extraNet=currentNet-baseNet;
    // MAD describes only the pre-rise baseline. With too few daily samples it
    // stays unknown; it is neither a confidence percentage nor a volume proxy.
    const mad=w.prices.length>=5?median(w.prices.map(p=>Math.abs(p-w.baseline))):null;
    const upper=w.prices[Math.floor((w.prices.length-1)*.75)];
    const entryPrice=Math.max(w.baseline*(1+w.threshold),upper*w.upperMargin,w.baseline+2*(mad??0));
    const exitPrice=Math.max(w.baseline*(1+w.exitThreshold),upper*w.exitUpperMargin,w.baseline+(mad??0));
    const passes=(price,offers,active)=>{
      if(!positive(price)||!Number.isFinite(offers)||offers<SIGNAL_RULES.minOffers)return false;
      const fee=feeAt(price);if(fee===null)return false;
      const gain=price-fee-baseNet;
      return gain>0&&price+1e-6>=(active?exitPrice:entryPrice)&&gain>=Math.max(1,baseNet*(active?w.exitNetThreshold:w.netThreshold));
    };
    return confirmationModes.flatMap(mode=>{
      let streak=[],counted=[],confirmed=false,previous=null;
      for(const p of recent.filter(([time,,,source])=>[1,2,3].includes(source)&&time>=now-mode.window&&time<=scan)){
        if(previous!==null&&p[0]-previous>mode.gap){streak=[];counted=[];confirmed=false;}
        if(p[3]===3||!passes(p[1],p[2],confirmed)){streak=[];counted=[];confirmed=false;}
        else{
          streak.push(p);
          // History insertion time and item.scan need not be identical. Nearby
          // rows cannot inflate the required count through two source clocks.
          if(!counted.length||p[0]-counted.at(-1)[0]>=SIGNAL_RULES.minSampleSpacing)counted.push(p);
          if(counted.length>=SIGNAL_RULES.minScans&&p[0]-streak[0][0]>=mode.span)confirmed=true;
        }
        previous=p[0];
      }
      // Both saved upstream scans and raw history rows are real observations.
      // The longer window must not depend on which endpoint supplied them.
      if(previous!==scan||!streak.length||!positive(extraNet))return [];
      const baselineChange=w.window==='24h'?recent.flatMap(([time])=>[time+6*FRESH_MS,time+30*FRESH_MS]).filter(time=>time>now):[];
      const validUntil=Math.min(scan+SIGNAL_RULES.quoteMaxAge,(today+1)*day,streak[0][0]+mode.window,...baselineChange);
      return [{...w,mode:mode.mode,extraNet,confirmed,mad,confirmations:counted.length,span:scan-streak[0][0],validUntil}];
    });
  }).sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||b.extraNet-a.extraNet||b.span-a.span);
  const rise=candidates[0],short=Boolean(rise?.confirmed),watch=Boolean(rise&&!short);
  const reason=short?'多次真实采样已复核高价和税后增收':watch?'观察中，等待更多真实采样':
    !fresh?'报价超过150分钟或时间无效':item.offers<SIGNAL_RULES.minOffers?'有效报价少于10条':!windows.some(w=>w.covered)?'历史覆盖不足':'当前未满足持续上涨条件';
  const stackCount=options.stack==='full'?(item.stack||1):1;
  const historicalSlots=(summary.daily||[]).filter(([date])=>date>=today-30&&date<today).map(([,price])=>{
    const fee=fleaFee(feeBasePrice(item,data),price,data.flea,options.intelligence||0,options.management||0,stackCount);
    return fee===null?null:(price*stackCount-fee)/(item.width*item.height);
  }).filter(Number.isFinite).sort((a,b)=>a-b);
  const stableDays=historicalSlots.filter(n=>n>=LONG_TERM_SLOT_MIN).length,lowerQuartile=historicalSlots[Math.floor(historicalSlots.length*.25)]??null;
  const currentFee=fleaFee(feeBasePrice(item,data),item.price,data.flea,options.intelligence||0,options.management||0,stackCount);
  const currentSlot=currentFee===null?0:(item.price*stackCount-currentFee)/(item.width*item.height);
  const long=historicalSlots.length>=24&&stableDays/historicalSlots.length>=.8&&lowerQuartile>=LONG_TERM_SLOT_MIN&&currentSlot>=LONG_TERM_SLOT_MIN&&
    ['可参考','报价延迟'].includes(quoteStatus(item,data,{...options,allowDelayed:true},now))&&!item.excluded;
  return {short,watch,state:short?'confirmed':watch?'watch':'normal',long,baseline:base,premium:change7,reference7:base,change7,extraNet:rise?.extraNet??null,priorDay,change24,days,confirmations:rise?.confirmations??0,
    confirmationMode:rise?.mode??null,confirmationSpanMs:rise?.span??0,baselineMad:rise?.mad??null,currentPrice:item.price,quoteAt:Number.isFinite(scan)?new Date(scan).toISOString():null,
    validUntil:rise?new Date(rise.validUntil).toISOString():null,
    riseWindow:rise?.window??null,riseBaseline:rise?.baseline??null,riseChange:rise?.change??null,reason,
    longDays:historicalSlots.length,lowerQuartile,longMedian:median(historicalSlots),
    longReason:long?'30日价格按现行费率回算：至少24日有效，至少80%日期每格净值达到3万。不是历史实际成交利润。':`30日高值观察 ${historicalSlots.length}/30 天；当前尚未满足每格3万的稳定高值条件。`,points:[]};
}
export function collectSellRecommendations(data, signals, options = {}, now = Date.now()) {
  const profile=resolveTradingProfile(options,data),rows=[];
  for(const item of values(data.items)){
    if(isExcluded(item,profile)||!['barter','intelligence','food'].includes(scavengingCategory(item))||
      !Number.isFinite(item.price)||item.price<50000||item.price>200000)continue;
    const entry=signals?.entries?.[item.id];if(!entry?.summary)continue;
    const trend=analyzeHistorySummary(entry.summary,item,data,profile,now);
    const sold=sale(item,data,{...profile,allowDelayed:true},1,now),row={item,...sold,kind:'loot'};
    if(!isPriceOpportunity(row,trend,now))continue;
    rows.push({itemId:item.id,item,price:item.price,net:sold.fleaNet,fee:sold.fee,extraNet:trend.extraNet,
      change:trend.riseChange,channel:'跳蚤',quoteAt:trend.quoteAt,reason:trend.reason});
  }
  return rows.sort((a,b)=>b.extraNet-a.extraNet||a.itemId.localeCompare(b.itemId)).slice(0,10);
}
export function analyzeHistory(points,item,data,options={},now=Date.now()) {
  return {...analyzeHistorySummary(summarizeHistory(points,item,now),item,data,options,now),points:cleanHistory(points,item,now).filter(p=>p.timestamp>=now-30*86400000).slice(-600)};
}
export function scenario(row,data,options={},price=row.item.price) {
  if(!positive(price)||row.item.types.includes('noFlea')||!data.flea.enabled) return null;
  const fee=fleaFee(feeBasePrice(row.item,data),price,data.flea,options.intelligence||0,options.management||0,row.count);
  if(fee===null) return null;
  const fleaNet=price*row.count-fee;
  const net=row.kind==='flip'?fleaNet:Math.max(fleaNet,row.traderNet || 0);
  const profit=row.kind==='loot'?net:Number.isFinite(row.purchase)?net-row.purchase-(row.fuel||0):null;
  const result={price,fee,net,profit,hourly:row.hours&&profit!==null?profit/row.hours:null,slotValue:net/(row.item.width*row.item.height)};
  return row.kind==='flip'?{...result,...flipUnitAmounts({...row,...result,channel:'跳蚤'})}:result;
}
export function profitStability(records,row,data,options={},now=Date.now()) {
  const expected=JSON.stringify([MODEL_VERSION,data.flea.sellOfferFeeRate,data.flea.sellRequirementFeeRate,feeBasePrice(row.item,data),row.count,row.seconds||0,
    row.recipe?.map(m=>[m.item.id,m.count,m.tool]) || [],row.level,row.task||null,row.editions||[]]);
  const today=new Date(now).toISOString().slice(0,10),cutoff=new Date(now-30*86400000).toISOString().slice(0,10);
  const matching=(records||[]).filter(d=>d.date>=cutoff&&d.date<today).map(d=>d.rows?.[row.id]).filter(r=>r?.version===expected && r.count>=4);
  const values=matching.map(r=>r.min).sort((a,b)=>a-b);
  const lower=values[Math.floor(values.length*.25)]??null;
  const compatible=(options.historyFullProgress??hasFullProgress(options,data)) && (options.intelligence||0)===3 && (options.management||0)===0 && !options.edition;
  const long=compatible && options.materialMode!=='owned' && matching.length>=24 && values.filter(v=>v>0).length/values.length>=.8 && lower>10000;
  return {long,days:matching.length,lower,reason:long?'至少24日配对成本记录支持稳定收益':!compatible?'当前角色条件与历史收益档案不同，暂不判定长线':`配对收益档案 ${matching.length}/30 天（每日至少4次）`};
}
