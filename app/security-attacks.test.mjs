import test from 'node:test';
import assert from 'node:assert/strict';
import {request as httpRequest} from 'node:http';
import {connect} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRadarServer} from './http-server.mjs';
import {createAccountsStore} from './accounts-store.mjs';
import {createAccountsHandler} from './accounts-service.mjs';
import {createCommentsStore} from './comments-store.mjs';
import {createCommentsHandler} from './comments-service.mjs';

const item={id:'5d1b392c86f77425243e98fe',name:'测试灯泡'};
const endpoint='/api/comments?item='+item.id+'&market=pve';
async function serve(t,{store={},files=new Map(),...options}={}){
  const server=createRadarServer(store,files,options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {server,origin:'http://127.0.0.1:'+server.address().port};
}
function raw(origin,path,{method='GET',headers={},chunks=[]}={}){
  return new Promise((resolve,reject)=>{
    const request=httpRequest(origin,{path,method,headers},response=>{
      const body=[];response.on('data',chunk=>body.push(chunk));
      response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,text:Buffer.concat(body).toString('utf8')}));
      response.on('error',reject);
    });
    request.on('error',reject);for(const chunk of chunks)request.write(chunk);request.end();
  });
}
async function accountsFixture(t){
  const accounts=createAccountsStore(':memory:'),comments=createCommentsStore(':memory:');
  t.after(()=>{accounts.close();comments.close();});
  const identities=[];
  for(const [name,level] of [['alice',18],['bob',55]]){
    const email=name+'@security.example';let code;
    const proof=await accounts.sendCode(email,name,async value=>{code=value.code;});
    const session=accounts.verifyCode({email,challenge:proof.challenge,code},name);
    accounts.saveSettings(session.user.id,{profiles:{pve:{playerLevel:level}}},0);identities.push(session);
  }
  const auth=createAccountsHandler(accounts,{status:async()=>({enabled:false,configured:false})});
  const {origin}=await serve(t,{accountHandler:auth.handle,commentsHandler:createCommentsHandler(comments,{requireUser:auth.requireUser,findItem:async id=>id===item.id?item:null})});
  const request=(identity,path,{method='GET',body,headers={}}={})=>fetch(origin+path,{method,headers:{Origin:origin,'Content-Type':'application/json',...(identity?{Cookie:'radar-player='+identity.token,'X-CSRF-Token':identity.csrf}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {origin,accounts,comments,identities,request};
}

test('account query IDs and mass assignment cannot read or overwrite another player',async t=>{
  const {identities:[alice,bob],request,accounts}=await accountsFixture(t);
  const read=await request(alice,'/api/account/settings?userId='+bob.user.id);
  assert.equal((await read.json()).settings.profiles.pve.playerLevel,18);
  for(const extra of [{userId:bob.user.id},{id:bob.user.id},{isAdmin:true}]){
    const changed=await request(alice,'/api/account/settings',{method:'PUT',body:{settings:{profiles:{pve:{playerLevel:99}}},revision:1,...extra}});
    assert.equal(changed.status,400);await changed.arrayBuffer();
  }
  assert.equal(accounts.settings(bob.user.id).settings.profiles.pve.playerLevel,55);
  assert.equal(accounts.settings(alice.user.id).settings.profiles.pve.playerLevel,18);
  const forged=await request(null,'/api/account/settings',{headers:{Cookie:'radar-player='+'A'.repeat(43)}});
  assert.equal(forged.status,401);await forged.arrayBuffer();
});

test('path-like and SQL-like nicknames remain literal JSON values, not file or database commands',async t=>{
  const {identities:[alice,bob],request,accounts}=await accountsFixture(t);
  for(const nickname of ['profile','../canary.txt',"' OR 1=1 --",'<svg/onload=1>']){
    const response=await request(alice,'/api/account/profile',{method:'PATCH',body:{nickname}});
    assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^application\/json/);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    const result=await response.json();assert.equal(result.user.nickname,nickname);assert.equal(result.user.id,alice.user.id);assert.equal(result.user.email,alice.user.email);
  }
  assert.equal(accounts.authenticate(bob.token).user.nickname,bob.user.nickname);
});

test('stored comment payloads need same-origin CSRF proof and cannot forge the author',async t=>{
  const {identities:[alice,bob],request,comments}=await accountsFixture(t);
  for(const headers of [{'X-CSRF-Token':''},{Origin:'https://foreign.example'},{Cookie:''}]){
    const response=await request(alice,endpoint,{method:'POST',body:{text:'blocked attack'},headers});
    assert([401,403].includes(response.status));await response.arrayBuffer();
  }
  const spoofed=await request(alice,endpoint,{method:'POST',body:{text:'forged author',userId:bob.user.id,nickname:'admin'}});
  assert.equal(spoofed.status,400);await spoofed.arrayBuffer();
  const text='<img src=x onerror=alert(1)>';const valid=await request(alice,endpoint,{method:'POST',body:{text}});
  assert.equal(valid.status,201);const result=await valid.json();assert.equal(result.comment.nickname,alice.user.nickname);assert.equal(result.comment.text,text);
  const publicResult=await request(null,endpoint),encoded=await publicResult.text();
  assert.match(publicResult.headers.get('content-type'),/^application\/json/);assert.equal(publicResult.headers.get('x-content-type-options'),'nosniff');
  for(const privateValue of [alice.user.email,alice.user.id,alice.token,alice.csrf])assert(!encoded.includes(privateValue));
  assert.equal(comments.list({itemId:item.id}).total,1);
});

test('unpublished files remain inaccessible through raw and encoded traversal paths',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'radar-security-canary-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const secret='unpublished-file-canary-'+crypto.randomUUID();await writeFile(join(directory,'canary.txt'),secret);
  const published=join(directory,'public.html');await writeFile(published,'<title>Public</title>');
  const {origin}=await serve(t,{files:new Map([['/',[published,'text/html']]])});
  for(const path of ['/canary.txt','/../canary.txt','/%2e%2e/canary.txt','/..%2fcanary.txt','/%252e%252e%252fcanary.txt','/.git/HEAD','/.env','/community/accounts.sqlite']){
    const result=await raw(origin,path);assert.equal(result.status,404);assert(!result.text.includes(secret));
  }
});

test('oversized chunked login bodies are rejected before password verification',async t=>{
  let checks=0;
  const auth=createAccountsHandler({authenticate:()=>null,loginPassword:async()=>{checks++;throw Object.assign(new Error('invalid'),{status:401});}},{status:async()=>({enabled:false,configured:false})});
  const {origin}=await serve(t,{accountHandler:auth.handle});
  const result=await raw(origin,'/api/account/login/password',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Transfer-Encoding':'chunked'},chunks:['{"password":"','A'.repeat(5000),'"}']});
  assert.equal(result.status,413);assert.equal(result.headers['cache-control'],'no-store');assert.equal(checks,0);
});

test('ambiguous content length and chunked framing cannot smuggle a second request',async t=>{
  let requests=0;const {server}=await serve(t,{accountHandler:async()=>{requests++;return Response.json({ok:true});}});
  const response=await new Promise((resolve,reject)=>{
    const socket=connect(server.address().port,'127.0.0.1'),chunks=[];
    socket.setTimeout(2000,()=>socket.destroy(new Error('parser test timeout')));
    socket.on('connect',()=>socket.write('POST /api/account/session HTTP/1.1\r\nHost: localhost\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\nGET /api/account/session HTTP/1.1\r\nHost: localhost\r\n\r\n'));
    socket.on('data',chunk=>chunks.push(chunk));socket.on('end',()=>resolve(Buffer.concat(chunks).toString()));socket.on('error',reject);
  });
  assert.match(response,/^HTTP\/1\.1 400 /);assert.equal(requests,0);
});

test('TRACE is refused and internal market errors do not disclose server details',async t=>{
  const canary='INTERNAL-PRIVATE-PATH-CANARY';
  const {origin}=await serve(t,{store:{namespace:crypto.randomUUID(),read:async()=>{throw new Error(canary);}}});
  const trace=await raw(origin,'/',{method:'TRACE'});assert.equal(trace.status,405);assert.equal(trace.headers['cache-control'],'no-store');
  const error=await fetch(origin+'/api/dashboard'),body=await error.text();assert.equal(error.status,502);assert(!body.includes(canary));assert(error.headers.has('content-security-policy'));assert.equal(error.headers.get('cache-control'),'no-store');
});

test('rate-limit and unexpected error responses retain transport and content protections',async t=>{
  const {origin}=await serve(t,{trustLoopbackProxy:true});
  const headers={'X-Forwarded-Proto':'https','X-Real-IP':'198.51.100.45'};
  for(let i=0;i<300;i++){const response=await fetch(origin+'/api/health',{headers});assert.equal(response.status,200);await response.arrayBuffer();}
  const blocked=await fetch(origin+'/api/health',{headers});assert.equal(blocked.status,429);await blocked.arrayBuffer();
  assert.equal(blocked.headers.get('cache-control'),'no-store');assert.equal(blocked.headers.get('strict-transport-security'),'max-age=31536000');assert.equal(blocked.headers.get('x-content-type-options'),'nosniff');assert(blocked.headers.has('content-security-policy'));
  const failure=await serve(t,{trustLoopbackProxy:true,accountHandler:async()=>{throw new Error('synthetic-internal-failure');}});
  const response=await fetch(failure.origin+'/api/account/session',{headers});assert.equal(response.status,500);assert.equal(response.headers.get('strict-transport-security'),'max-age=31536000');assert.equal(response.headers.get('cache-control'),'no-store');assert(response.headers.has('content-security-policy'));assert(!(await response.text()).includes('synthetic-internal-failure'));
});
