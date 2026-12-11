import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {createBrowserLive,createWorker,BROWSER_SCOPE,URI} from './browser-live.mjs';
const owner={userId:'lab-owner',tenantId:'lab-tenant'};
const actor={...owner,scopes:[BROWSER_SCOPE]};
const home='https://browser.example.invalid/';
const report=home+'reports';
test('disabled default and no browser resources',async()=>{
 const b=createBrowserLive();
 assert.deepEqual(b.listTools(actor),[]);
 assert.deepEqual(b.listResources(actor),[]);
 await assert.rejects(b.callTool(actor,'browser_start',{url:home}));
 assert.throws(()=>b.readResource(actor,URI));
});
test('owner, scope, resource and input validation before worker',async()=>{
 let calls=0;
 const b=createBrowserLive({enabled:true,owner,worker:{call:async()=>{calls++;throw Error()}}});
 for(const who of [null,{...actor,userId:'other'},{...actor,tenantId:'other'},{...actor,scopes:[]}]){
  assert.equal(b.listTools(who).length,0);
  assert.equal(b.listResources(who).length,0);
  await assert.rejects(b.callTool(who,'browser_start',{url:home}));
  assert.throws(()=>b.readResource(who,URI));
 }
 for(const url of ['https://example.com/','http://127.0.0.1/','file:///etc/passwd','https://browser.example.invalid/?x=1']){
  await assert.rejects(b.callTool(actor,'browser_start',{url}));
 }
 await assert.rejects(b.callTool(actor,'browser_start',{url:home,owner:'fake'}));
 await assert.rejects(b.callTool(actor,'browser_click',{}));
 assert.equal(calls,0);
 assert.equal(b.listTools(actor).length,5);
 assert.equal(b.listResources(actor)[0].uri,URI);
 const res=b.readResource(actor,URI).contents[0];
 assert.equal(res.mimeType,'text/html;profile=mcp-app');
 assert.match(res.text,/ui\/initialize/);
 assert.deepEqual(res._meta.ui.csp.connectDomains,[]);
});
test('actual sandboxed Chromium: start, navigate, capture, reject foreign session, close', {timeout:45000},async()=>{
 const worker=createWorker({python:process.env.LAB_PYTHON,chromium:process.env.LAB_CHROMIUM});
 const b=createBrowserLive({enabled:true,owner,worker});
 try{
  const first=await b.callTool(actor,'browser_start',{url:home});
  assert.equal(first.structuredContent.synthetic,true);
  assert.equal(first.structuredContent.url,home);
  const id=first.structuredContent.sessionId;
  const a=Buffer.from(first._meta.jpegBase64,'base64');
  assert.equal(a.readUInt16BE(0),0xffd8);
  assert.ok(a.length>1000);
  assert.equal(first.structuredContent.jpegBase64,undefined);
  await assert.rejects(b.callTool(actor,'browser_start',{url:home}));
  await assert.rejects(b.callTool(actor,'browser_navigate',{sessionId:'00000000-0000-0000-0000-000000000000',url:report}));
  const next=await b.callTool(actor,'browser_navigate',{sessionId:id,url:report});
  assert.equal(next.structuredContent.url,report);
  assert.match(next.structuredContent.title,/Relatórios/);
  const image=Buffer.from(next._meta.jpegBase64,'base64');
  assert.notDeepEqual(a,image);
  if(process.env.LAB_CAPTURE)writeFileSync(process.env.LAB_CAPTURE,image);
  const view=await b.callTool(actor,'browser_view',{sessionId:id});
  assert.equal(view.structuredContent.sequence,3);
  await assert.rejects(b.callTool(actor,'browser_frame',{sessionId:id}));
  await new Promise(r=>setTimeout(r,800));
  const frame=await b.callTool(actor,'browser_frame',{sessionId:id});
  assert.equal(frame.structuredContent.sequence,4);
  assert.equal((await b.callTool(actor,'browser_close',{sessionId:id})).structuredContent.state,'closed');
  await assert.rejects(b.callTool(actor,'browser_navigate',{sessionId:id,url:home}));
  console.log('REAL_CHROMIUM_OFFLINE_SESSION=PASS');
 }finally{worker.stop()}
});
