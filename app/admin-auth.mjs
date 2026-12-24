import { randomBytes,scrypt as derive,timingSafeEqual,createHash } from 'node:crypto';
import { promisify } from 'node:util';
import {open,readFile,writeFile,rename,unlink} from 'node:fs/promises';
const scrypt=promisify(derive),parameters={N:32768,r:8,p:3,maxmem:64*1024*1024};
let active=0;
async function digest(password,salt,version){
  if(active>=2)throw Object.assign(new Error('登录繁忙，请稍后重试'),{status:503});
  active++;
  try{return await scrypt(password,salt,64,{...parameters,p:version===1?1:3});}finally{active--;}
}
export const secretToken=()=>randomBytes(32).toString('base64url');
export const secretDigest=value=>createHash('sha256').update(value).digest('hex');
export async function passwordCredential(password){
  if(typeof password!=='string'||password.length<12||password.length>128||Buffer.byteLength(password)>256)throw new Error('管理员密码需为12–128个字符');
  const salt=randomBytes(32).toString('hex');
  const hash=(await digest(password,salt,2)).toString('hex');
  return {version:2,salt,hash,updatedAt:new Date().toISOString()};
}
export async function verifyPassword(password,credential){
  if(typeof password!=='string'||password.length<1||Buffer.byteLength(password)>256)return false;
  if(![1,2].includes(credential?.version)||!/^[a-f0-9]{64}$/.test(credential.salt||'')||!/^[a-f0-9]{128}$/.test(credential.hash||''))throw new Error('管理员凭据格式错误');
  const actual=await digest(password,credential.salt,credential.version);
  return timingSafeEqual(actual,Buffer.from(credential.hash,'hex'));
}

// Login migration and the password CLI share a lock. A concurrent reset must
// never be overwritten by an upgrade derived from an older password.
export async function savePasswordCredential(path,credential,{expected}={}){
  const lockPath=path+'.lock',temporary=path+'.'+randomBytes(12).toString('hex')+'.tmp';let lock;
  for(let attempt=0;attempt<25;attempt++){
    try{lock=await open(lockPath,'wx',0o600);break;}
    catch(error){if(error.code!=='EEXIST')throw error;await new Promise(resolve=>setTimeout(resolve,40));}
  }
  if(!lock)throw Object.assign(new Error('管理员凭据正在更新，请稍后重试'),{status:503});
  try{
    await lock.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));
    if(expected){
      const current=JSON.parse(await readFile(path,'utf8'));
      if(JSON.stringify(current)!==JSON.stringify(expected))return false;
    }
    await writeFile(temporary,JSON.stringify(credential),{mode:0o600,flag:'wx'});
    await rename(temporary,path);return true;
  }finally{
    try{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
    finally{try{await lock.close();}finally{await unlink(lockPath);}}
  }
}
