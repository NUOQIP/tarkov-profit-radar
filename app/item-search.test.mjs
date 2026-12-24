import test from 'node:test';
import assert from 'node:assert/strict';
import {createItemSearch} from './item-search.mjs';

const row=(name,extra={})=>({kind:'loot',item:{id:'item-1',name,...extra}});

test('full pinyin and initials search arbitrary names and inner Chinese words',()=>{
  const search=createItemSearch();
  for(const [name,queries] of [
    ['电线',['dianxian','dx','DIANXIAN','DX','dian xian']],
    ['电容',['dianrong','dr']],
    ['罐装热棒能量饮料',['guanzhuangrebangnengliangyinliao','gzrbnlyl','rebang','nlyl']],
    ['注射器',['zhusheqi','zsq']],
    ['钥匙',['yaoshi','ys']],
    ['弹药箱',['danyaoxiang','dyx']],
    ['重型防弹衣',['zhongxingfangdanyi','zxfdy']],
    ['铝制夹板',['lvzhijiaban','lzjb','lüzhijiaban','lu:zhijiaban']],
  ])for(const query of queries)assert.equal(search.matches(row(name),query),true,`${name}: ${query}`);
});

test('Chinese, English, IDs, aliases and multiple words retain their existing meaning',()=>{
  const search=createItemSearch(),gpu=row('显卡',{id:'gpu-id-123',english:'Graphics card',shortName:'GPU',slug:'graphics-card'});
  for(const query of ['显卡','Graphics CARD','gpu-id-123','gpu','xianka','xk','  ＸＫ  ',''])assert(search.matches(gpu,query),query);
  assert.equal(search.matches(row('Magpul 枪托',{english:'Magpul stock'}),'gpu'),false);
  assert.equal(search.matches(row('滤芯'),'lvxin'),true);
  assert.equal(search.matches(row('白糖'),'sugar'),true);
  assert.equal(search.matches(row('电线'),'不存在'),false);
  assert.equal(search.matches(row('电线'),'ianxian'),false);
  assert.equal(search.matches(gpu,'xk missing'),false);
});

test('weapon models and Chinese names can be searched together',()=>{
  const search=createItemSearch(),weapon=row('AK-74N 突击步枪');
  for(const query of ['AK-74N tjbq','ak74ntujibuqiang','ak74ntjbq','突击','tjbq'])assert(search.matches(weapon,query),query);
});

test('traders, facilities and recipe ingredients share pinyin search across pages',()=>{
  const search=createItemSearch();
  const craft={...row('弹药箱'),kind:'craft',station:{name:'工作台'},recipe:[{item:{name:'电线',english:'Wires'}}]};
  const flip={...row('钱箱'),kind:'flip',trader:{name:'机械师',slug:'mechanic'},recipe:[{item:{name:'电容'}}]};
  for(const query of ['gzt','gongzuotai','dianxian','dx','dyx gzt wires'])assert(search.matches(craft,query),query);
  for(const query of ['jxs','jixieshi','dianrong','dr','qx mechanic'])assert(search.matches(flip,query),query);
  assert.equal(search.matches(craft,'dr'),false);
});

test('run search prefers exact and prefix names in pinyin as well as Chinese',()=>{
  const search=createItemSearch(),exact=row('电线'),prefix=row('电线卷'),inside=row('一卷电线');
  for(const query of ['电线','dianxian','dx','dian xian']){
    assert.equal(search.relevance(exact,query),2,query);
    assert.equal(search.relevance(prefix,query),1,query);
    assert.equal(search.relevance(inside,query),0,query);
  }
});

test('cached indexes follow updated names and material data, including reused IDs',()=>{
  const search=createItemSearch(),item=row('电线');
  assert(search.matches(item,'dx'));
  item.item.name='电容';
  assert.equal(search.matches(item,'dx'),false);
  assert(search.matches(item,'dr'));
  const next=row('注射器');
  assert.equal(search.matches(next,'dx'),false);
  assert(search.matches(next,'zsq'));
  next.recipe=[{item:{name:'电线'}}];
  assert(search.matches(next,'dx'));
  next.recipe[0].item.name='电容';
  assert.equal(search.matches(next,'dx'),false);
});
