import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import * as jose from 'jose';
import {createDemoRuntime} from './runtime.mjs';
import {createHttpServer} from './server.mjs';

test('SDK and signed JWT smoke test', {timeout:20000}, async()=>{
  const issuer='https://id.example.test/realms/demo';
  const resource='https://example.test/mcp',clientId='unidesk-mcp';
  const {publicKey,privateKey}=await jose.generateKeyPair('RS256');
  const keys=jose.createLocalJWKSet({keys:[await jose.exportJWK(publicKey)]});
  const runtime=createDemoRuntime({issuer,resource,clientId,
    jose:{...jose,createRemoteJWKSet:()=>keys},
    sdk:{Server,StreamableHTTPServerTransport,ListToolsRequestSchema,CallToolRequestSchema},
    resolveTenant:async({subject})=>subject==='alice'?'demo':null});
  const token=await new jose.SignJWT({typ:'Bearer',azp:clientId,scope:'unidesk:demo'})
    .setProtectedHeader({alg:'RS256'}).setIssuer(issuer).setAudience(resource)
    .setSubject('alice').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const server=createHttpServer(runtime);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const send=(bearer,method,params={})=>new Promise((resolve,reject)=>{
      const body=JSON.stringify({jsonrpc:'2.0',id:1,method,params});
      const req=request({hostname:'127.0.0.1',port:server.address().port,path:'/mcp',
        method:'POST',headers:{host:'example.test',authorization:'Bearer '+bearer,
        'content-type':'application/json',accept:'application/json, text/event-stream',
        'mcp-protocol-version':'2025-11-25'}},res=>{
        let text='';res.setEncoding('utf8');res.on('data',c=>text+=c);
        res.on('end',()=>resolve({status:res.statusCode,text}));res.on('error',reject);
      });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('timeout')));req.end(body);
    });
    assert.equal((await send('invalid','tools/list')).status,401);
    const r=await send(token,'tools/list');
    assert.equal(r.status,200,r.text);
    assert.equal(JSON.parse(r.text).result.tools.length,5);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
