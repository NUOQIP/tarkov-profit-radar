import {pinyin} from './pinyin-pro.mjs';

const ALIASES={ledx:'ledx',gpu:'显卡',bitcoin:'比特币',sugar:'白糖',water:'水',filter:'滤芯',led:'ledx',xianka:'显卡',baitang:'白糖',lvxin:'滤芯',shuixing:'水',yaoshi:'钥匙',yiliaobao:'医疗包',zhentou:'注射器'};
const normalize=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
const phonetic=value=>value.replace(/u:|ü/g,'v').replace(/['’]/g,'');
const han=/\p{Script=Han}/u;
const itemFields=item=>[item?.id,item?.name,item?.shortName,item?.english,item?.slug];

// One search instance serves all pages. Names are converted lazily and reused
// across recipes and market refreshes; row caches follow row object lifetimes.
export function createItemSearch(){
  const rows=new WeakMap(),names=new Map();
  let lastQuery,lastTerms;
  function terms(query){
    const normalized=normalize(query);
    if(normalized!==lastQuery){
      lastQuery=normalized;
      lastTerms=normalized?normalized.split(/\s+/).map(text=>({text,alias:Object.hasOwn(ALIASES,text)?ALIASES[text]:null,pinyin:phonetic(text)})):[];
    }
    return lastTerms;
  }
  function field(value){
    const text=normalize(value);
    if(!text)return null;
    let cached=names.get(text);
    if(cached)return cached;
    cached={text,roman:null};
    names.set(text,cached);
    if(names.size>20000)names.delete(names.keys().next().value);
    return cached;
  }
  function index(row){
    const values=[...itemFields(row.item),row.trader?.name,row.trader?.slug,row.station?.name,
      ...(row.recipe||[]).flatMap(material=>[material.item?.name,material.item?.english])];
    const signature=JSON.stringify(values);
    let cached=rows.get(row);
    if(cached?.signature===signature)return cached;
    const fields=values.map(field).filter(Boolean),text=fields.map(f=>f.text).join(' ');
    cached={signature,fields,text,words:new Set(text.split(/[^a-z0-9]+/)),primary:itemFields(row.item).slice(1).map(field).filter(Boolean)};
    rows.set(row,cached);
    return cached;
  }
  function romanized(f){
    if(f.roman)return f.roman;
    if(!han.test(f.text))return f.roman=[];
    const units=[];
    for(const part of f.text.match(/\p{Script=Han}+|[^\p{Script=Han}]+/gu)){
      if(han.test(part)){
        for(const syllable of pinyin(part,{toneType:'none',type:'array',v:true}))units.push([syllable,syllable[0]]);
      }else{
        for(const word of part.match(/[a-z0-9]+/g)||[])units.push([word,word]);
      }
    }
    // Keep syllable boundaries: "dian" can match 电, but "ian" cannot.
    f.roman=[0,1].map(kind=>{
      let text='';const starts=[];
      for(const unit of units){starts.push(text.length);text+=unit[kind];}
      return {text,starts};
    });
    return f.roman;
  }
  function matches(row,query){
    const tokens=terms(query);
    if(!tokens.length)return true;
    const record=index(row);
    return tokens.every(token=>{
      // Preserve word-only English aliases: "gpu" must not match "Magpul".
      if(token.alias)return record.text.includes(token.alias)||record.words.has(token.text);
      if(record.text.includes(token.text))return true;
      if(!/^[a-z0-9]+$/.test(token.pinyin))return false;
      return record.fields.some(f=>romanized(f).some(r=>r.starts.some(start=>r.text.startsWith(token.pinyin,start))));
    });
  }
  function relevance(row,query){
    const normalized=normalize(query),text=Object.hasOwn(ALIASES,normalized)?ALIASES[normalized]:normalized;
    if(!text)return 0;
    const roman=phonetic(text).replace(/\s+/g,''),usePinyin=/^[a-z0-9]+$/.test(roman);
    let score=0;
    for(const f of index(row).primary){
      if(f.text===text)return 2;
      if(f.text.startsWith(text))score=1;
      if(usePinyin)for(const r of romanized(f)){
        if(r.text===roman)return 2;
        if(r.text.startsWith(roman))score=1;
      }
    }
    return score;
  }
  return {matches,relevance};
}
