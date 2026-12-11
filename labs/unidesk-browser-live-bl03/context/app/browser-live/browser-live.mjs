// Candidate module: trusted actor must originate from validated server-side OAuth.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
export const BROWSER_SCOPE='unidesk:browser.lab';
export const URI='ui://unidesk/browser-live-v1.html';
const PAGES=['https://browser.example.invalid/','https://browser.example.invalid/reports'];
const sid={type:'string',pattern:'^[a-f0-9-]{36}$'};
const url={type:'string',enum:PAGES};
const spec=(name,description,properties,required,extra={})=>({
 name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
 ...extra
});
const outputSchema={type:'object',properties:{
  sessionId:sid,state:{type:'string',enum:['active','closed']},synthetic:{type:'boolean',const:true},
  url,title:{type:'string'},width:{type:'integer'},height:{type:'integer'},
  sequence:{type:'integer'},remainingSeconds:{type:'integer'}
},required:['sessionId','state','synthetic'],additionalProperties:false};
const tools=[
 spec('browser_start','Start an isolated synthetic browser session; no external network.',{url},['url'],{_meta:{ui:{resourceUri:URI}}}),
 spec('browser_view','Render the existing synthetic browser session in an embedded viewer.',{sessionId:sid},['sessionId'],{_meta:{ui:{resourceUri:URI}}}),
 spec('browser_frame','Refresh the synthetic browser screenshot.',{sessionId:sid},['sessionId']),
 spec('browser_navigate','Navigate only between the two synthetic pages.',{sessionId:sid,url},['sessionId','url']),
 spec('browser_close','Close the synthetic browser session and erase its context.',{sessionId:sid},['sessionId'])
];
const reject=()=>Error('REQUEST_REJECTED');
export function createWorker({python,chromium}){
 if(!python?.startsWith('/') || !chromium?.startsWith('/'))throw reject();
 const home=mkdtempSync(join(tmpdir(),'uds-browser-'));
 const child=spawn(python,[fileURLToPath(new URL('./worker.py',import.meta.url))],{
  env:{PATH:'/usr/bin:/bin',HOME:home,TMPDIR:home,CHROMIUM_EXECUTABLE:chromium,PYTHONUNBUFFERED:'1'},
  stdio:['pipe','pipe','ignore']
 });
 let pending=null,serial=0,dead=false;
 const stop=()=>{dead=true;child.stdin.destroy();child.kill('SIGTERM');};
 function fail(){if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(reject());}stop();}
 child.once('close',()=>rmSync(home,{recursive:true,force:true}));
 child.on('error',fail);child.on('exit',fail);child.stdin.on('error',fail);
 const lines=createInterface({input:child.stdout});
 lines.on('line',line=>{
  if(!pending || line.length>450000)return fail();
  try{
   const data=JSON.parse(line);
   if(data.id!==pending.id)return fail();
   const p=pending;pending=null;clearTimeout(p.timer);
   if(data.error)p.reject(reject());else p.resolve(data.result);
  }catch{fail();}
 });
 return {
  call(op,args){
   if(dead||pending)return Promise.reject(reject());
   return new Promise((resolve,rejectPromise)=>{
    const id=++serial;
    pending={id,resolve,reject:rejectPromise,timer:setTimeout(fail,20000)};
    child.stdin.write(JSON.stringify({id,op,args})+'\n');
   });
  },
  stop:fail
 };
}
export function createBrowserLive({enabled=false,owner,worker}={}){
 if(enabled && (!owner?.userId || !owner?.tenantId || !worker?.call))throw reject();
 const bound=enabled?Object.freeze({userId:owner.userId,tenantId:owner.tenantId}):null;
 const authorized=actor=>enabled && actor?.userId===bound.userId &&
  actor?.tenantId===bound.tenantId && Array.isArray(actor.scopes) && actor.scopes.includes(BROWSER_SCOPE);
 let lastFrameAt=0;
 return {
  listTools:actor=>authorized(actor)?structuredClone(tools.map(t=>({...t,outputSchema,
    annotations:{readOnlyHint:['browser_view','browser_frame'].includes(t.name),destructiveHint:false,openWorldHint:false,idempotentHint:false}}))):[],
  listResources:actor=>authorized(actor)?[{uri:URI,name:'Browser Live laboratory',mimeType:'text/html;profile=mcp-app'}]:[],
  readResource(actor,uri){
   if(!authorized(actor)||uri!==URI)throw reject();
   return {contents:[{uri:URI,mimeType:'text/html;profile=mcp-app',
    text:readFileSync(new URL('./widget.html',import.meta.url),'utf8'),
    _meta:{ui:{prefersBorder:true,csp:{connectDomains:[],resourceDomains:[],frameDomains:[]}}}}]};
  },
  async callTool(actor,name,args={}){
   if(!authorized(actor))throw reject();
   const tool=tools.find(x=>x.name===name);
   if(!tool || !args || Array.isArray(args) || typeof args!=='object')throw reject();
   const keys=Object.keys(args);
   if(keys.length!==tool.inputSchema.required.length ||
      !tool.inputSchema.required.every(k=>keys.includes(k)))throw reject();
   if('sessionId' in args && (typeof args.sessionId!=='string'||!/^[a-f0-9-]{36}$/.test(args.sessionId)))throw reject();
   if('url' in args && !PAGES.includes(args.url))throw reject();
   if(name==='browser_frame'||name==='browser_view'){
    const now=Date.now();if(now-lastFrameAt<750)throw reject();lastFrameAt=now;
   }
   const op={browser_start:'start',browser_view:'frame',browser_frame:'frame',browser_navigate:'navigate',browser_close:'close'}[name];
   const {jpegBase64,...state}=await worker.call(op,args);
   const result={structuredContent:state,content:[{type:'text',text:`Browser lab: ${state.state}; synthetic only.`}]};
   if(jpegBase64)result._meta={jpegBase64};
   return result;
  }
 };
}
