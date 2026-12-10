import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMcpAdapter} from './mcp-http.mjs';
const actor={tenantId:'a',userId:'u',scopes:['unidesk:demo']};
const sdk={
  Server:class{
    handlers={};
    setRequestHandler(k,h){this.handlers[k]=h}
    async connect(t){t.handlers=this.handlers}
    async close(){}
  },
  StreamableHTTPServerTransport:class{
    constructor(opts){assert.equal(opts.sessionIdGenerator,undefined)}
    async handleRequest(req,res,body){return this.handlers[body.method](body)}
  },
  ListToolsRequestSchema:'list',CallToolRequestSchema:'call'
};
const options={engine:{create:(a)=>({userId:a.userId})},sdk,resource:'https://example.test/mcp',issuer:'https://id.example.test',
  verifyToken:async t=>t==='valid'?actor:t==='wrong'?{...actor,scopes:[]}:null};
const adapter=createMcpAdapter(options);
function response(){return {once(){},writeHead(code,headers){this.code=code;this.headers=headers},end(){}}}
test('HTTPS required',()=>assert.throws(()=>createMcpAdapter({...options,resource:'http://example.test'})));
test('reject missing, invalid and unscoped bearer',async()=>{
  for(const authorization of [undefined,'Bearer invalid','Bearer wrong']){
    const res=response();
    await adapter.handle({headers:{authorization}},res,{method:'list'});
    assert.equal(res.code,401);
    assert.match(res.headers['WWW-Authenticate'],/oauth-protected-resource/);
  }
});
test('authorized tool discovery declares OAuth',async()=>{
  const result=await adapter.handle({headers:{authorization:'Bearer valid'}},response(),{method:'list'});
  assert.equal(result.tools[0].securitySchemes[0].type,'oauth2');
});
test('authorized demo call uses server identity',async()=>{
  const result=await adapter.handle({headers:{authorization:'Bearer valid'}},response(),
    {method:'call',params:{name:'email_review_demo',arguments:{}}});
  assert.equal(JSON.parse(result.content[0].text).synthetic,true);
  const spoof=await adapter.handle({headers:{authorization:'Bearer valid'}},response(),
    {method:'call',params:{name:'mission_create',arguments:{objective:'email.review',userId:'other'}}});
  assert.equal(spoof.isError,true);
  const created=await adapter.handle({headers:{authorization:'Bearer valid'}},response(),
    {method:'call',params:{name:'mission_create',arguments:{objective:'email.review'}}});
  assert.equal(JSON.parse(created.content[0].text).userId,'u');
});
