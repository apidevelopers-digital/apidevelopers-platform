import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as jose from 'jose';
import {createDemoRuntime} from './runtime.mjs';
import {createHttpServer} from './server.mjs';
import {createWorker, BROWSER_SCOPE, URI} from './browser-live/browser-live.mjs';

const mode=process.env.BL02_SDK_MODE;
if(!['mock','real'].includes(mode)) throw Error('EXPLICIT_SDK_MODE_REQUIRED');
const workerMode=process.env.BL02_WORKER_MODE;
if(!['chromium','fixture'].includes(workerMode)) throw Error('EXPLICIT_WORKER_MODE_REQUIRED');
const issuer='https://issuer.example.invalid/realms/test';
const resource='https://mcp.example.invalid/mcp';
const clientId='unidesk-test';
const owner={userId:'owner-test',tenantId:'tenant-test'};
const home='https://browser.example.invalid/';
const report=home+'reports';
const schemaNames={
  ListToolsRequestSchema:'tools/list',CallToolRequestSchema:'tools/call',
  ListResourcesRequestSchema:'resources/list',ReadResourceRequestSchema:'resources/read'
};
let sdk;
if(mode==='real'){
  const {Server}=await import('@modelcontextprotocol/sdk/server/index.js');
  const {StreamableHTTPServerTransport}=await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const types=await import('@modelcontextprotocol/sdk/types.js');
  sdk={Server,StreamableHTTPServerTransport,...types};
} else {
  class McpError extends Error { constructor(code,message){super(message);this.code=code;} }
  class Server {
    constructor(info,{capabilities}){this.handlers=new Map();this.capabilities=capabilities;}
    setRequestHandler(schema,handler){if(!schema)throw Error('missing schema');this.handlers.set(schema,handler);}
    async connect(transport){transport.server=this;}
    async close(){}
  }
  class Transport {
    async handleRequest(req,res,body){
      let reply;
      try{
        const fn=this.server.handlers.get(body.method);
        if(!fn)throw new McpError(-32601,'Unknown method');
        reply={jsonrpc:'2.0',id:body.id,result:await fn(body)};
      }catch(e){reply={jsonrpc:'2.0',id:body.id,error:{code:e.code??-32603,message:'Request rejected'}};}
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify(reply));
    }
  }
  sdk={Server,StreamableHTTPServerTransport:Transport,McpError,ErrorCode:{InvalidParams:-32602},...schemaNames};
}
const keys=await jose.generateKeyPair('RS256');
const jwk=await jose.exportJWK(keys.publicKey);
jwk.kid='bl02-local';jwk.alg='RS256';
const verifier={...jose,createRemoteJWKSet:()=>jose.createLocalJWKSet({keys:[jwk]})};
async function token(overrides={}){
  const now=Math.floor(Date.now()/1000);
  return new jose.SignJWT({iss:issuer,aud:resource,azp:clientId,sub:owner.userId,typ:'Bearer',
    scope:'openid unidesk:demo '+BROWSER_SCOPE,iat:now,exp:now+300,...overrides})
    .setProtectedHeader({alg:'RS256',kid:'bl02-local'}).sign(keys.privateKey);
}
const config={issuer,resource,clientId,jose:verifier,sdk,
  resolveTenant:async({subject})=>['owner-test','other-test'].includes(subject)?'tenant-test':null};
const err=r=>assert.equal(r.result?.isError,true);
let id=0;
async function listen(runtime){
 const s=createHttpServer(runtime,{port:0});
 s.listen(0,'127.0.0.1');await once(s,'listening');
 return {s,url:`http://127.0.0.1:${s.address().port}/mcp`};
}
async function rpc(server,jwt,method,params={}){
 const body=JSON.stringify({jsonrpc:'2.0',id:++id,method,params});
 return new Promise((resolve,reject)=>{
   const req=request(server.url,{method:'POST',headers:{Host:'mcp.example.invalid',
      ...(jwt?{Authorization:'Bearer '+jwt}:{}),'Content-Type':'application/json',
      'Content-Length':Buffer.byteLength(body),Accept:'application/json, text/event-stream',
      'MCP-Protocol-Version':'2025-03-26'},signal:AbortSignal.timeout(24000)},res=>{
      const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);
      res.on('end',()=>{try{
        if(res.statusCode!==200)return resolve({status:res.statusCode});
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      }catch(e){reject(e)}});
   });
   req.on('error',reject);req.end(body);
 });
}
async function close(server){
 if(server?.s.listening){server.s.closeAllConnections();await new Promise(r=>server.s.close(r));}
}
function fixtureWorker(){
 let session,sequence=0,url;
 const jpegBase64=readFileSync(new URL('./browser-live/browser-frame.jpg',import.meta.url)).toString('base64');
 return {stop(){session=null;},async call(op,args){
   if(op==='start'){if(session)throw Error();session=randomUUID();url=args.url;}
   else if(!session||args.sessionId!==session)throw Error();
   if(op==='close'){const old=session;session=null;return {sessionId:old,state:'closed',synthetic:true};}
   if(op==='navigate')url=args.url;
   return {sessionId:session,state:'active',synthetic:true,url,title:url===report?'Relatórios':'Início',
    width:960,height:540,sequence:++sequence,remainingSeconds:299,jpegBase64};
 }};
}
test('BL-02 signed JWT, HTTP adapter, resources and browser lifecycle',{timeout:60000},async()=>{
 let runtime, lab, baseline, calls=0, raw;
 try {
  const good=await token(), weak=await token({scope:'openid unidesk:demo'}),
    foreign=await token({sub:'other-test'});
  baseline=await listen(createDemoRuntime(config));
  const names=(r)=>r.result.tools.map(t=>t.name).sort();
  const old=names(await rpc(baseline,good,'tools/list'));
  assert.equal(old.length,5);
  assert.deepEqual(createDemoRuntime(config).metadata.scopes_supported,['unidesk:demo']);
  err(await rpc(baseline,good,'tools/call',{name:'browser_start',arguments:{url:home}}));
  console.log('DISABLED_DEFAULT_FIVE_TOOLS=PASS');

  raw=workerMode==='chromium'?createWorker({python:process.env.LAB_PYTHON,chromium:process.env.LAB_CHROMIUM}):fixtureWorker();
  const worker={stop:()=>raw.stop(),call:(...a)=>{calls++;return raw.call(...a);}};
  runtime=createDemoRuntime({...config,browserLab:{enabled:true,owner,worker}});
  lab=await listen(runtime);
  assert.deepEqual(runtime.metadata.scopes_supported,['unidesk:demo',BROWSER_SCOPE]);
  for(const jwt of [weak,foreign]){
    assert.deepEqual(names(await rpc(lab,jwt,'tools/list')),old);
    assert.deepEqual((await rpc(lab,jwt,'resources/list')).result.resources,[]);
    assert.ok((await rpc(lab,jwt,'resources/read',{uri:URI})).error);
    err(await rpc(lab,jwt,'tools/call',{name:'browser_start',arguments:{url:home}}));
  }
  for(const jwt of [null,await token({aud:'https://wrong.example.invalid'}),await token({azp:'wrong'}),
    await token({exp:Math.floor(Date.now()/1000)-60}),await token({sub:'unknown'}),await token({scope:BROWSER_SCOPE})]){
    assert.equal((await rpc(lab,jwt,'tools/list')).status,401);
  }
  const list=(await rpc(lab,good,'tools/list')).result.tools;
  assert.equal(list.length,10);
  assert.deepEqual(list.filter(t=>!t.name.startsWith('browser_')).map(t=>t.name).sort(),old);
  for(const t of list.filter(t=>t.name.startsWith('browser_'))){
    assert.deepEqual(t._meta.securitySchemes[0].scopes,['unidesk:demo',BROWSER_SCOPE]);
    assert.equal(t.annotations.openWorldHint,false);
    assert.ok(t.outputSchema);
  }
  assert.equal(list.find(t=>t.name==='browser_start')._meta.ui.resourceUri,URI);
  assert.equal(list.find(t=>t.name==='browser_view')._meta.ui.resourceUri,URI);
  assert.equal((await rpc(lab,good,'resources/list')).result.resources[0].uri,URI);
  const widget=(await rpc(lab,good,'resources/read',{uri:URI})).result.contents[0];
  assert.equal(widget.mimeType,'text/html;profile=mcp-app');
  assert.match(widget.text,/ui\/initialize/);
  assert.deepEqual(widget._meta.ui.csp.connectDomains,[]);
  assert.ok((await rpc(lab,good,'resources/read',{uri:'file:///etc/passwd'})).error);
  console.log('OWNER_TEN_TOOLS_AND_UI_RESOURCE=PASS');
  err(await rpc(lab,good,'tools/call',{name:'browser_start',arguments:{url:'https://example.com/'}}));
  err(await rpc(lab,good,'tools/call',{name:'browser_start',arguments:{url:home,owner:'fake'}}));
  assert.equal(calls,0);
  console.log('UNAUTHORIZED_WORKER_CALLS=0');

  // Existing tool dispatch is real canonical engine, not a fixture.
  const create=await rpc(lab,good,'tools/call',{name:'mission_create',arguments:{objective:'service.review'}});
  const mission=JSON.parse(create.result.content[0].text);
  assert.equal(mission.state,'draft');
  err(await rpc(lab,foreign,'tools/call',{name:'mission_status',arguments:{missionId:mission.id}}));
  assert.equal(JSON.parse((await rpc(lab,good,'tools/call',{name:'mission_stop',arguments:{missionId:mission.id}})).result.content[0].text).state,'stopped');
  assert.equal(JSON.parse((await rpc(lab,weak,'tools/call',{name:'email_review_demo',arguments:{}})).result.content[0].text).synthetic,true);
  console.log('CANONICAL_MISSION_AND_EMAIL_DEMO_PRESERVED=PASS');

  const call=async(name,args)=>{
    const r=await rpc(lab,good,'tools/call',{name,arguments:args});
    assert.ok(r.result&&!r.result.isError,JSON.stringify({error:r.error,isError:r.result?.isError}));
    return r.result;
  };
  const first=await call('browser_start',{url:home});
  const sid=first.structuredContent.sessionId;
  assert.equal(first.structuredContent.synthetic,true);
  assert.equal(first.structuredContent.url,home);
  assert.equal(first.structuredContent.jpegBase64,undefined);
  const img=Buffer.from(first._meta.jpegBase64,'base64');
  assert.equal(img.readUInt16BE(0),0xffd8);
  assert.ok(img.length>1000&&img.length<=300000);
  const next=await call('browser_navigate',{sessionId:sid,url:report});
  assert.equal(next.structuredContent.url,report);
  if(workerMode==='chromium') assert.notDeepEqual(Buffer.from(next._meta.jpegBase64,'base64'),img);
  const view=await call('browser_view',{sessionId:sid});
  assert.equal(view.structuredContent.sequence,3);
  await new Promise(r=>setTimeout(r,800));
  const frame=await call('browser_frame',{sessionId:sid});
  assert.equal(frame.structuredContent.sequence,4);
  assert.equal((await call('browser_close',{sessionId:sid})).structuredContent.state,'closed');
  err(await rpc(lab,good,'tools/call',{name:'browser_navigate',arguments:{sessionId:sid,url:home}}));
  console.log('BROWSER_LIFECYCLE=PASS');
  console.log('SDK_MODE='+mode);
  console.log('WORKER_MODE='+workerMode);
  console.log('EXTERNAL_BROWSING=false');
  console.log('CHATGPT_WIDGET_REAL=PENDING');
 } finally { await close(lab); await close(baseline); runtime?.dispose(); if(!runtime)raw?.stop(); }
});
