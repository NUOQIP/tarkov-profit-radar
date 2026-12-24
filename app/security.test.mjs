import test from 'node:test';
import assert from 'node:assert/strict';
import {createRadarServer} from './http-server.mjs';
import {createAccountsHandler} from './accounts-service.mjs';

async function serve(t,options={},files=new Map()){
  const server=createRadarServer({},files,options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return 'http://127.0.0.1:'+server.address().port;
}

test('public documents isolate scripts and objects; HSTS only trusts real TLS or the configured proxy',async t=>{
  const files=new Map([['/',[null,'text/html',{body:Buffer.from('<!doctype html><title>Security fixture</title>')}]]]);
  for(const trusted of [false,true]){
    const origin=await serve(t,{trustLoopbackProxy:trusted},files);
    const response=await fetch(origin,{headers:{'X-Forwarded-Proto':'https','X-Real-IP':'198.51.100.55'}});
    assert.equal(response.status,200);
    const policy=response.headers.get('content-security-policy');
    assert.match(policy,/(?:^|; )script-src 'self'(?:;|$)/);
    assert.match(policy,/script-src-attr 'none'/);
    assert.match(policy,/object-src 'none'/);
    assert.match(policy,/base-uri 'none'/);
    assert.match(policy,/frame-ancestors 'none'/);
    assert.match(policy,/form-action 'self'/);
    assert.match(policy,/(?:^|; )img-src 'self' data:(?:;|$)/);
    assert.match(policy,/(?:^|; )connect-src 'self'(?:;|$)/);
    assert.match(policy,/(?:^|; )style-src 'self'(?:;|$)/);
    assert.match(policy,/style-src-attr 'unsafe-inline'/);
    assert(!/unsafe-eval/.test(policy));
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.equal(response.headers.get('strict-transport-security'),trusted?'max-age=31536000':null);
    await response.arrayBuffer();
    const plain=await fetch(origin);assert.equal(plain.headers.get('strict-transport-security'),null);await plain.arrayBuffer();
    const admin=await fetch(origin+'/admin/'),adminPolicy=admin.headers.get('content-security-policy');
    assert.match(adminPolicy,/(?:^|; )img-src 'self'(?:;|$)/);
    assert.match(adminPolicy,/object-src 'none'/);assert(!/unsafe-inline/.test(adminPolicy));await admin.arrayBuffer();
  }
});

test('public HTTP and foreign-origin password attempts fail before password verification',async t=>{
  let checks=0;
  const account=createAccountsHandler({authenticate:()=>null,loginPassword:async()=>{
    checks++;throw Object.assign(new Error('邮箱或密码不正确'),{status:401});
  }},{status:async()=>({enabled:false,configured:false})});
  const origin=await serve(t,{trustLoopbackProxy:true,accountHandler:account.handle});
  const secureOrigin=origin.replace('http:','https:');
  const body=JSON.stringify({email:'audit@example.test',password:'audit-only-passphrase'});
  for(const [protocol,site] of [['http',origin],['https','https://other.example'],['https','null'],['https',null]]){
    const headers={'Content-Type':'application/json','X-Real-IP':'198.51.100.55','X-Forwarded-Proto':protocol,...(site?{Origin:site}:{})};
    const response=await fetch(origin+'/api/account/login/password',{method:'POST',headers,body});
    assert.equal(response.status,403);assert.equal(response.headers.get('cache-control'),'no-store');
    assert(!response.headers.has('set-cookie'));await response.arrayBuffer();
  }
  assert.equal(checks,0);
  const allowed=await fetch(origin+'/api/account/login/password',{method:'POST',body,headers:{'Content-Type':'application/json',Origin:secureOrigin,'X-Real-IP':'198.51.100.55','X-Forwarded-Proto':'https'}});
  assert.equal(allowed.status,401);assert.equal(checks,1);
  const message=await allowed.text();assert(!message.includes('audit-only-passphrase'));assert(!allowed.headers.has('set-cookie'));
});
