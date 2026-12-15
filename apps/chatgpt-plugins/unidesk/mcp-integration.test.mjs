import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMissionEngine} from './mission-engine.mjs';
import {createToolDispatcher} from './mcp-tools.mjs';
const a={tenantId:'a',userId:'one',scopes:['unidesk:demo']};
const b={...a,tenantId:'b'};
const c={...a,userId:'two'};
const call=createToolDispatcher({engine:createMissionEngine(),verifyRequest:async ctx=>({a,b,c}[ctx])});
const read=r=>JSON.parse(r.content[0].text);
test('mission lifecycle through dispatcher',async()=>{
  const m=read(await call('mission_create',{objective:'email.review'},'a'));
  const args={missionId:m.id};
  assert.equal(read(await call('mission_preview',args,'a')).realExecution,false);
  assert.equal(read(await call('mission_stop',args,'a')).state,'stopped');
  assert.equal((await call('mission_preview',args,'a')).isError,true);
});
test('cross tenant and cross user denied',async()=>{
  const m=read(await call('mission_create',{objective:'email.review'},'a'));
  for(const ctx of ['b','c']) assert.equal((await call('mission_status',{missionId:m.id},ctx)).isError,true);
});
test('unsupported objective denied',async()=>{
  assert.equal((await call('mission_create',{objective:'email.send'},'a')).isError,true);
});
