import {mkdir,mkdtemp,readFile,writeFile,copyFile,lstat,stat} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {releaseRuntime} from './release-runtime.mjs';
import {refreshMarket} from '../app/data-service.mjs';
import {localStore} from '../app/local-store.mjs';
import {MARKETS,MODEL_VERSION} from '../app/model.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const [version,runtimeDir,compilerPath]=process.argv.slice(2);
if(process.platform!=='win32'||!/^\d{4}\.\d{1,2}\.\d{1,2}(\.\d+)?$/.test(version)||!runtimeDir||!compilerPath)
  throw new Error('Usage on Windows: node scripts/package-windows.mjs YYYY.M.D runtime-directory ISCC.exe');
const runtime=resolve(runtimeDir),iscc=resolve(compilerPath),source=join(root,'deploy/windows');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const node=await readFile(join(runtime,'node.exe'));
if(sha(node)!=='48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e')
  throw new Error('Expected the official Node.js 24.24.0 Windows x64 binary');
const output=join(root,'outputs'),name='LootRadar-'+version+'-Windows-x64';
await mkdir(output,{recursive:true});await mkdir(join(root,'work'),{recursive:true});
const staging=await mkdtemp(join(root,'work','windows-release-')),payload=join(staging,'payload');
const {client,files}=await releaseRuntime(root);
const manifest={service:'tarkov-profit-radar',version,platform:'win32-x64',runtime:'24.24.0',
  modelVersion:MODEL_VERSION,client,markets:{},files:{}};
async function include(path,bytes){
  if(/(^|\/)(?:\.env[^/]*|\.git|\.cache|accounts\.sqlite.*|comments\.sqlite.*|mail\.json|credentials\.json|.*\.(?:pem|key|log)|backups|work|outputs)(\/|$)/i.test(path))
    throw new Error('Unexpected file in release: '+path);
  await mkdir(dirname(join(payload,path)),{recursive:true});
  await writeFile(join(payload,path),bytes,{flag:'wx'});
  manifest.files[path]=sha(bytes);
}
for(const file of files.sort()){
  if(file.startsWith('docs/')&&!file.startsWith('docs/licenses/'))continue;
  if(file.startsWith('node_modules/')&&!/^node_modules\/nodemailer\/(dist\/[^/].*|LICENSE|package\.json)$/.test(file))continue;
  const path=join(root,file);
  if(!(await lstat(path)).isFile())throw new Error('Missing file or symbolic link: '+file);
  await include(file,await readFile(path));
}
await include('node.exe',node);
await include('docs/licenses/node.txt',await readFile(join(runtime,'LICENSE')));
await include('LootRadar.ico',await readFile(join(source,'LootRadar.ico')));
await include('使用说明.txt',Buffer.from('\uFEFF'+(await readFile(join(source,'使用说明.txt'),'utf8')).replace(/\r?\n/g,'\r\n')));
// Collect a new, public-only batch. This store never opens the developer profile
// or a hosted account database. Include neither server history nor local overrides.
const isolated=localStore(join(staging,'collection'));
for(const market of Object.keys(MARKETS)){
  const result=await refreshMarket(isolated,market),snapshot=result.dashboard?.snapshot;
  if(result.warning||snapshot?.market!==market||snapshot.modelVersion!==MODEL_VERSION||
     !Number.isFinite(Date.parse(snapshot.fetchedAt))||Object.keys(snapshot.items||{}).length<1000)
    throw new Error('Incomplete initial market: '+market);
  manifest.markets[market]={fetchedAt:snapshot.fetchedAt,items:Object.keys(snapshot.items).length};
  await include('seed/'+market+'.json',Buffer.from(JSON.stringify(snapshot)));
}
const run=(file,args)=>execFileSync(file,args,{cwd:root,stdio:'inherit',windowsHide:true});
run(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
  '/nologo','/target:winexe','/platform:x64','/codepage:65001','/utf8output','/optimize+',
  '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/win32icon:'+join(payload,'LootRadar.ico'),
  '/out:'+join(staging,'Launcher.exe'),join(source,'Launcher.cs')]);
await include('Launcher.exe',await readFile(join(staging,'Launcher.exe')));
await writeFile(join(payload,'RELEASE.json'),JSON.stringify(manifest,null,2)+'\n');
run(iscc,['/Qp','/DRelease='+version,'/DPayload='+payload,'/DArtifacts='+staging,join(source,'LootRadar.iss')]);
const installer=join(staging,name+'.exe'),hash=sha(await readFile(installer));
const destination=join(output,basename(installer));
await copyFile(installer,destination);
await writeFile(destination+'.sha256',hash+'  '+basename(installer)+'\n');
console.log(JSON.stringify({installer:destination,hash,payload,bytes:(await stat(installer)).size,
  markets:manifest.markets,files:Object.keys(manifest.files).length},null,2));
