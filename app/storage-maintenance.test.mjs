import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,readdir,utimes,symlink,readFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {localStore} from './local-store.mjs';
import {maintainStorage,reconcileQuoteHistory} from './storage-maintenance.mjs';
import {readLocalQuotes} from './quote-history.mjs';
import {copyMarketBackup} from '../scripts/backup-market.mjs';
const DAY=86400000,NOW=Date.parse('2026-10-26T12:00:00Z');
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'radar-maintenance-'));t.after(()=>rm(root,{recursive:true,force:true}));return {root,store:localStore(root)};}
const day=(date,price=100)=>({version:1,market:'pve',date,revision:3,items:{x:[[Date.parse(date+'T12:00:00Z'),price,10,1]]}});
async function age(root,key,at){await utimes(join(root,key),new Date(at),new Date(at));}
test('write, update and delete share a key queue without nested update deadlock',async t=>{
 const {store}=await fixture(t);
 await Promise.all([store.write('counter.json',{n:1}),store.update('counter.json',v=>({n:v.n+1})),store.delete('counter.json'),store.update('counter.json',v=>({n:(v?.n||0)+10})),store.update('counter.json',async v=>({n:v.n+1}))]);
 assert.deepEqual(await store.read('counter.json'),{n:11});
 await Promise.all(Array.from({length:100},()=>store.update('counter.json',v=>({n:v.n+1}))));assert.equal((await store.read('counter.json')).n,111);
});
test('failed atomic replacement leaves no temporary file and queue recovers',async t=>{
 const {root,store}=await fixture(t);await mkdir(join(root,'blocked.json'));
 await assert.rejects(store.write('blocked.json',{n:1}));assert.deepEqual(await readdir(root),['blocked.json']);
 await assert.rejects(store.write('bad.json',{n:1n}));assert.deepEqual(await readdir(root),['blocked.json']);
 await store.write('bad.json',{ok:true});assert.equal((await store.read('bad.json')).ok,true);
});
test('startup reconstructs an orphan current day and replaces stale index from actual day files',async t=>{
 const {store}=await fixture(t);await store.write('quote-history/pve/2026-10-26.json',day('2026-10-26'));
 await store.write('quote-history/pve/index.json',{market:'pve',days:{'2026-10-25':{revision:100,medians:{x:5}}}});
 await store.write('quote-history/pve/2026-10-25.json',{market:'regular',date:'2026-10-25',items:{}});
 assert.deepEqual(await reconcileQuoteHistory(store),{recovered:1,invalid:1});
 assert.deepEqual(Object.keys((await store.read('quote-history/pve/index.json')).days),['2026-10-26']);
 assert.equal((await readLocalQuotes(store,'pve','x',NOW))[0].priceMin,100);
});
test('retention uses complete UTC days and never traverses private data',async t=>{
 const {root,store}=await fixture(t);
 for(const kind of ['quote-history','ledger'])for(const date of ['2026-09-25','2026-09-26'])await store.write(kind+'/pve/'+date+'.json',day(date));
 for(const key of ['accounts/x.json','community/x.json','admin/x.json','collection-status/pve.json']){await store.write(key,{keep:1});await age(root,key,NOW-100*DAY);}
 await maintainStorage(store,{now:NOW});
 for(const kind of ['quote-history','ledger']){assert.equal(await store.read(kind+'/pve/2026-09-25.json'),null);assert(await store.read(kind+'/pve/2026-09-26.json'));}
 for(const key of ['accounts/x.json','community/x.json','admin/x.json','collection-status/pve.json'])assert(await store.read(key));
});
test('history expiration preserves any recent point and temporary files wait a full day',async t=>{
 const {root,store}=await fixture(t);
 for(const [name,points] of [['old',[{timestamp:NOW-31*DAY}]],['recent',[{timestamp:NOW-DAY}]]]){const key='history/pve/'+name+'.json';await store.write(key,{at:NOW-40*DAY,points});await age(root,key,NOW-40*DAY);}
 for(const [name,at] of [['stale',NOW-DAY-1],['boundary',NOW-DAY],['fresh',NOW]]){const key='media/'+name+'.tmp';await store.write(key,{});await age(root,key,at);}
 await maintainStorage(store,{now:NOW});assert.equal(await store.read('history/pve/old.json'),null);assert(await store.read('history/pve/recent.json'));assert.equal(await store.read('media/stale.tmp'),null);assert(await store.read('media/boundary.tmp'));assert(await store.read('media/fresh.tmp'));
});
test('media budget counts JSON bytes, honors pins and rechecks concurrently replaced files',async t=>{
 const {root,store}=await fixture(t);const media=at=>({at,type:'image/png',data:'A'.repeat(200),etag:'x'});
 await store.write('media/old.json',media(NOW-31*DAY));await store.write('media/pin.json',media(NOW-31*DAY));const unpin=store.pin('media/pin.json');
 await store.write('media/race.json',media(NOW-31*DAY));let replaced=false;
 await maintainStorage(store,{now:NOW,mediaBudget:1,beforeDelete:async key=>{if(key==='media/race.json'&&!replaced){replaced=true;await store.write(key,media(NOW));}}});
 assert.equal(await store.read('media/old.json'),null);assert(await store.read('media/pin.json'));assert.equal((await store.read('media/race.json')).at,NOW);unpin();
 const result=await maintainStorage(store,{now:NOW,mediaBudget:300});assert.equal(await store.read('media/pin.json'),null);assert.equal(result.mediaBytes,(await lstat(join(root,'media/race.json'))).size);
});
test('maintenance and startup reject symlink directories and symlink files',async t=>{
 const {root,store}=await fixture(t),outside=await mkdtemp(join(tmpdir(),'radar-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));
 const external=localStore(outside);await external.write('x.json',{secret:1});
 try{await symlink(outside,join(root,'media'),'junction');}catch(error){if(error.code==='EPERM'){t.skip('Platform disallows symlinks');return;}throw error;}
 await mkdir(join(root,'ledger','pve'),{recursive:true});try{await symlink(join(outside,'x.json'),join(root,'ledger','pve','2026-01-01.json'));}catch(error){if(error.code!=='EPERM')throw error;t.diagnostic('Windows file symlink privilege unavailable; directory junctions verified');}
 await mkdir(join(root,'quote-history'));await symlink(outside,join(root,'quote-history','pve'),'junction');
 await maintainStorage(store,{now:NOW+100*DAY,mediaBudget:0});await reconcileQuoteHistory(store);assert.equal((await external.read('x.json')).secret,1);assert.equal(await external.read('index.json'),null);
});
test('backup includes current day and restores matching quote index despite missing source index',async t=>{
 const {root,store}=await fixture(t);await store.write('quote-history/pve/2026-10-26.json',day('2026-10-26'));await store.write('ledger/pve/2026-10-26.json',{rows:[1]});
 const target=join(root,'snapshot');assert.equal((await copyMarketBackup(root,target)).copied,2);
 const restored=localStore(target);assert.equal((await readLocalQuotes(restored,'pve','x',NOW)).length,1);assert.deepEqual(await restored.read('ledger/pve/2026-10-26.json'),{rows:[1]});
 await store.write('quote-history/pve/2026-10-25.json',{broken:1});await assert.rejects(copyMarketBackup(root,join(root,'failed')));
});

test('backup CLI executes through the deployed current-version directory link',async t=>{
 const {execFileSync}=await import('node:child_process'),{fileURLToPath}=await import('node:url');
 const {root,store}=await fixture(t),current=join(root,'current'),target=join(root,'snapshot');
 await symlink(fileURLToPath(new URL('../',import.meta.url)),current,'junction');
 await store.write('quote-history/pve/2026-10-26.json',day('2026-10-26'));
 const entry=join(current,'scripts','backup-market.mjs');
 execFileSync(process.execPath,[entry,root,target],{stdio:'pipe',windowsHide:true});
 assert.equal((await readLocalQuotes(localStore(target),'pve','x',NOW)).length,1);
 assert.throws(()=>execFileSync(process.execPath,[entry],{stdio:'pipe',windowsHide:true}),/Supply market data directory/);
});

test('daily shell backup restores current quotes and SQLite; failed run publishes nothing and keeps old backups',async t=>{
 const {existsSync}=await import('node:fs'),{execFileSync}=await import('node:child_process'),{writeFile}=await import('node:fs/promises'),{resolve}=await import('node:path');
 const bash=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'/bin/bash';if(!existsSync(bash)){t.skip('bash unavailable');return;}
 const {root,store}=await fixture(t),destination=join(root,'backups'),current=join(root,'current');await mkdir(destination);
 await symlink(resolve('.'),current,'junction');
 await store.write('quote-history/pve/2026-10-26.json',day('2026-10-26'));await store.write('ledger/pve/2026-10-26.json',{rows:[42]});await store.write('admin/mail.json',{private:true});await mkdir(join(root,'community'));
 const {DatabaseSync}=await import('node:sqlite');for(const name of ['accounts','comments']){const db=new DatabaseSync(join(root,'community',name+'.sqlite'));db.exec('CREATE TABLE check_row (value INTEGER); INSERT INTO check_row VALUES (42)');db.close();}
 const posix=value=>value.replaceAll('\\','/').replace(/^([A-Za-z]):/,(_,drive)=>'/'+drive.toLowerCase());let script=await readFile(new URL('../deploy/tencent/backup.sh',import.meta.url),'utf8');
 script=script.replace('destination=/var/backups/tarkov-radar',"destination='"+posix(destination)+"'").replace('node=/opt/tarkov-radar/node/bin/node',"node='"+posix(process.execPath)+"'").replace('scripts=/opt/tarkov-radar/current/scripts',"scripts='"+posix(join(current,'scripts'))+"'").replaceAll('/var/lib/tarkov-radar',posix(root));
 if(process.platform==='win32')script=script.replace('install -d -m 0700', 'mkdir -p').replace('flock -n 9 || exit 1', ': # flock is unavailable in the Windows test runtime');
 const scriptPath=join(root,'backup-test.sh');await writeFile(scriptPath,script);execFileSync(bash,[posix(scriptPath)],{stdio:'pipe'});
 const files=await readdir(destination),archive=files.find(name=>name.startsWith('market-'));assert(archive);assert(files.some(name=>name.startsWith('accounts-')));assert(files.some(name=>name.startsWith('comments-')));
 const restored=join(root,'restored');await mkdir(restored);execFileSync(bash,['-c','tar -xzf "$1" -C "$2"','restore',posix(join(destination,archive)),posix(restored)],{stdio:'pipe'});
 assert.equal((await readLocalQuotes(localStore(restored),'pve','x',NOW)).length,1);assert.deepEqual(await localStore(restored).read('ledger/pve/2026-10-26.json'),{rows:[42]});
 for(const name of files.filter(name=>name.endsWith('.sqlite'))){const db=new DatabaseSync(join(destination,name),{readOnly:true});assert.equal(db.prepare('SELECT value FROM check_row').get().value,42);db.close();}
 const old=join(destination,'market-old.tar.gz');await writeFile(old,'keep');await utimes(old,new Date(NOW-100*DAY),new Date(NOW-100*DAY));const before=(await readdir(destination)).sort();
 await store.write('quote-history/pve/2026-10-25.json',{broken:true});assert.throws(()=>execFileSync(bash,[posix(scriptPath)],{stdio:'pipe'}));assert.deepEqual((await readdir(destination)).sort(),before);assert.equal(await readFile(old,'utf8'),'keep');
});




test('temp-only namespaces preserve formal JSON even when its mtime is old',async t=>{
 const {root,store}=await fixture(t);
 const directories=['source/pve','snapshot','dashboard','signals','signal-scan','market-status','refresh-lease','publication-lease','history-lease','collection-status'];
 for(const directory of directories)for(const suffix of ['json','tmp']){const key=directory+'/keep.'+suffix;await store.write(key,{keep:true});await age(root,key,NOW-40*DAY);}
 await maintainStorage(store,{now:NOW});for(const directory of directories){assert(await store.read(directory+'/keep.json'));assert.equal(await store.read(directory+'/keep.tmp'),null);}
});
test('backup tolerates GC removing only fully expired days; recent disappearance fails',async t=>{
 const {root,store}=await fixture(t);
 for(const date of ['2026-09-25','2026-09-26'])await store.write('quote-history/pve/'+date+'.json',day(date));
 const first=await copyMarketBackup(root,join(root,'gc-safe'),{now:NOW,beforeCopy:async(kind,market,name)=>{if(name==='2026-09-25.json')await store.delete(kind+'/'+market+'/'+name);}});assert.equal(first.copied,1);
 await assert.rejects(copyMarketBackup(root,join(root,'gc-recent'),{now:NOW,beforeCopy:(kind,market,name)=>store.delete(kind+'/'+market+'/'+name)}),{code:'ENOENT'});
});
