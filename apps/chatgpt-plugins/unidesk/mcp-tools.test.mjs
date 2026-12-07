import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createToolDispatcher,listTools} from './mcp-tools.mjs';
const actor={tenantId:'a',userId:'one',scopes:['unidesk:demo']};
const engine={create(a,o){assert.equal(a.userId,'one');return {objective:o,realExecution:false};}};
const verifyRequest=async ctx=>ctx==='valid'?actor:ctx==='wrongScope'?{...actor,scopes:[]}:null;
const call=createToolDispatcher({engine,verifyRequest});
test('only five bounded tools, no sends or execution',()=>{
  assert.equal(listTools().length,5);
  assert.equal(listTools().some(t=>/send|execute|approve|browser/.test(t.name)),false);
});
test('reject unauthorized and wrong scope',async()=>{
  for(const context of [null,'wrongScope']) assert.equal((await call('email_review_demo',{},context)).isError,true);
});
test('reject injected identity and unknown tools',async()=>{
  assert.equal((await call('mission_create',{objective:'email.review',userId:'two'},'valid')).isError,true);
  assert.equal((await call('email_send',{},'valid')).isError,true);
});
test('trusted identity reaches engine and email is fictional',async()=>{
  const created=await call('mission_create',{objective:'email.review"},'valid');
  assert.equal(JSON.parse(created.content[0].text).realExecution,false);
  const demo=JSON.parse((await call('email_review_demo',{},'valid')).content[0].text);
  assert.equal(demo.synthetic,true);
  assert.equal(demo.messages.length,2);
});
