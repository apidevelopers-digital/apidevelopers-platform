import {test} from 'node:test';
import assert from 'node:assert/strict';
import {listTools,createToolDispatcher} from './mcp-tools.mjs';
const call=createToolDispatcher({engine:{},verifyRequest:async x=>x});
const actor={tenantId:'demo',userId:'demo',scopes:['unidesk:demo']};
test('bounded catalog',()=>assert.equal(listTools().length,5));
test('anonymous denied',async()=>assert.equal((await call('email_review_demo',{},null)).isError,true));
test('extra arguments denied',async()=>assert.equal((await call('email_review_demo',{userId:'other'},actor)).isError,true));
test('synthetic review',async()=>assert.equal(JSON.parse((await call('email_review_demo',{},actor)).content[0].text).synthetic,true));
