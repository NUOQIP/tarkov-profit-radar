import test from 'node:test';
import assert from 'node:assert/strict';
import {get} from 'node:http';
import {gunzipSync,brotliDecompressSync} from 'node:zlib';
import { clientAddress,createRadarServer,acceptedEncoding,matchesEtag } from './http-server.mjs';

const request=(peer,header)=>({socket:{remoteAddress:peer},headers:{'x-real-ip':header}});
test('forwarded client addresses require an explicitly trusted loopback proxy',()=>{
  assert.equal(clientAddress(request('127.0.0.1','198.51.100.1')),'127.0.0.1');
  assert.equal(clientAddress(request('203.0.113.1','198.51.100.1'),true),'203.0.113.1');
  assert.equal(clientAddress(request('::ffff:127.0.0.1','198.51.100.1'),true),'198.51.100.1');
  for(const header of ['198.51.100.1, 203.0.113.1','bad-address',undefined]){
    assert.equal(clientAddress(request('127.0.0.1',header),true),'127.0.0.1');
  }
});

test('local tunnel keeps the public hostname, HTTPS and visitor address separate from local administration',async t=>{
  const tunnelHost='market.example.org';
  const server=createRadarServer({},new Map(),{tunnelHost,accountHandler:async(req,url,ctx)=>Response.json({ip:ctx.ip,secure:ctx.secure})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port;
  const read=(headers,path='/')=>new Promise((resolve,reject)=>{
    get(origin+path,{headers},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));}).on('error',reject);
  });
  const publicHeaders={host:tunnelHost,'cf-connecting-ip':'2001:db8::4','x-forwarded-proto':'https','x-real-ip':'127.0.0.1'};
  assert.deepEqual(JSON.parse((await read(publicHeaders)).body),{ip:'2001:db8::4',secure:true});
  assert.deepEqual(JSON.parse((await read({'x-real-ip':'203.0.113.5','x-forwarded-proto':'https'})).body),{ip:'127.0.0.1',secure:false});
  for(const path of ['/admin','/admin/','/admin/api/session','/x/../admin'])assert.equal((await read(publicHeaders,path)).status,404);
  for(const host of ['other.example.org','127.0.0.1'])assert.equal((await read({...publicHeaders,host})).status,421);
  assert.equal((await read({host:tunnelHost})).status,403);
  assert.equal((await read({...publicHeaders,'cf-connecting-ip':'127.0.0.1, 192.0.2.1'})).status,403);
  assert.equal((await read({...publicHeaders,'x-forwarded-proto':'other'})).status,403);
  const redirect=await read({...publicHeaders,'x-forwarded-proto':'http'},'/?market=pve');
  assert.equal(redirect.status,308);assert.equal(redirect.headers.location,'https://market.example.org/?market=pve');
});

test('compression negotiation respects quality and validators accept weak or multiple tags',()=>{
  assert.equal(acceptedEncoding('gzip, br'),'br');assert.equal(acceptedEncoding('br;q=0, gzip;q=.8'),'gzip');
  assert.equal(acceptedEncoding('br;q=.5, gzip;q=1'),'gzip');assert.equal(acceptedEncoding('gzip;q=0'),null);
  assert.equal(acceptedEncoding('br;q=invalid'),null);assert(matchesEtag('"old", W/"value"','"value"'));
  assert(matchesEtag('*','W/"value"'));assert(!matchesEtag('"old"','W/"value"'));
});

test('immutable assets reuse compressed bytes, return empty 304/HEAD, and private responses stay separate',async t=>{
  const content=Buffer.from('/* readable browser bundle */\n'.repeat(3000));
  const files=new Map([['/assets/test.js',[null,'text/javascript',{body:content,immutable:true}]]]);
  const server=createRadarServer({},files,{accountHandler:async(req,url)=>url.pathname==='/api/account/session'?Response.json({marker:req.headers.cookie||'guest',text:'private '.repeat(200)},{headers:{'Cache-Control':'no-store'}}):null});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port;
  const raw=(path,headers={},method='GET')=>new Promise((resolve,reject)=>{
    get(origin+path,{headers,method},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));response.on('error',reject);}).on('error',reject);
  });
  const br=await raw('/assets/test.js',{'Accept-Encoding':'br, gzip'});assert.equal(br.headers['content-encoding'],'br');assert.match(br.headers['cache-control'],/immutable/);assert.deepEqual(brotliDecompressSync(br.body),content);
  assert.match(br.headers['content-security-policy'],/img-src 'self' data:;/);assert.match(br.headers['content-security-policy'],/connect-src 'self';/);assert(!br.headers['content-security-policy'].includes('https://assets.tarkov.dev'));
  const gz=await raw('/assets/test.js',{'Accept-Encoding':'gzip'});assert.equal(gz.headers['content-encoding'],'gzip');assert.deepEqual(gunzipSync(gz.body),content);
  const concurrent=await Promise.all(Array.from({length:8},()=>raw('/assets/test.js',{'Accept-Encoding':'br'})));for(const result of concurrent)assert.deepEqual(result.body,br.body);
  const unchanged=await raw('/assets/test.js',{'If-None-Match':br.headers.etag});assert.equal(unchanged.status,304);assert.equal(unchanged.body.length,0);
  const head=await raw('/assets/test.js',{},'HEAD');assert.equal(Number(head.headers['content-length']),content.length);assert.equal(head.body.length,0);
  for(const marker of ['account-a','account-b']){
    const response=await raw('/api/account/session',{Cookie:marker,'Accept-Encoding':'br'});
    assert.equal(response.headers['cache-control'],'no-store');assert.equal(JSON.parse(brotliDecompressSync(response.body)).marker,marker);
  }
});

test('separate visitors behind the configured proxy do not share the request limit',async t=>{
  const server=createRadarServer({},new Map(),{trustLoopbackProxy:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const url=`http://127.0.0.1:${server.address().port}/api/health`;
  async function get(ip){const r=await fetch(url,{headers:{'X-Real-IP':ip}});await r.arrayBuffer();return r.status;}
  for(let i=0;i<300;i++)assert.equal(await get('198.51.100.1'),200);
  assert.equal(await get('198.51.100.1'),429);
  assert.equal(await get('198.51.100.2'),200);
});

test('HTTP client disconnect aborts the image context and a later handler error skips the destroyed response',async t=>{
  const logs=[];t.mock.method(console,'error',value=>logs.push(value));
  let entered,aborted;const started=new Promise(resolve=>entered=resolve),cancelled=new Promise(resolve=>aborted=resolve);
  const server=createRadarServer({},new Map(),{imageHandler:async(_req,_url,{signal})=>{entered();await new Promise(resolve=>signal.addEventListener('abort',()=>{aborted();resolve();},{once:true}));throw new Error('cancelled image handler');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=get('http://127.0.0.1:'+server.address().port+'/media/v1/cancel.webp');client.on('error',()=>{});
  await started;client.destroy();await cancelled;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(logs,[]);
});
