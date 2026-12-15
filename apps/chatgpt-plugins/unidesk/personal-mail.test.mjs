import test from 'node:test';
import assert from 'node:assert/strict';
import {createPersonalMailTools} from './personal-mail.mjs';

const actor={userId:'test-user',tenantId:'test-tenant',scopes:['unidesk:mail.read']};
const flags={ok:true,readOnly:true,execution:false,messagesSent:false,secretsExposed:false};
function fixture(overrides={}) {
  const calls=[];
  const provider={
    health:async a=>(calls.push(['health',a]),{...flags,...a}),
    mailboxes:async a=>(calls.push(['mailboxes',a]),{...flags,...a,mailboxes:['INBOX','INBOX.Sent','secs).']}),
    search:async a=>(calls.push(['search',a]),{...flags,account:a.account,mailbox:'INBOX',bodyReturned:false,count:1,
      messages:[{date:'date',from:'synthetic',subject:'demo',messageId:'demo-id',body:'must not return'}]})
  };
  return {calls,tools:createPersonalMailTools({enabled:true,owner:actor,accounts:['owner-a','owner-b'],provider,...overrides})};
}
test('disabled by default',async()=>{
  const t=createPersonalMailTools();
  assert.deepEqual(t.listTools(actor),[]);
  await assert.rejects(t.call(actor,'email_accounts',{}),/REQUEST_REJECTED/);
});
test('only the bound owner with explicit scope sees or calls tools',async()=>{
  const {tools,calls}=fixture();
  for(const a of [{...actor,userId:'other'},{...actor,tenantId:'other'},{...actor,scopes:['unidesk:demo']},null]){
    assert.deepEqual(tools.listTools(a),[]);
    await assert.rejects(tools.call(a,'email_search',{account:'owner-a',query:'demo',limit:1}),/REQUEST_REJECTED/);
  }
  assert.equal(calls.length,0);
  assert.equal(tools.listTools(actor).length,4);
});
test('account allowlist and unknown operations fail closed',async()=>{
  const {tools,calls}=fixture();
  assert.deepEqual((await tools.call(actor,'email_accounts',{})).accounts,['owner-a','owner-b']);
  for(const [name,args] of [['email_send',{}],['email_search',{account:'other',query:'demo',limit:1}],['email_search',{account:'owner-a',query:'demo\n',limit:1}],['email_search',{account:'owner-a',query:'demo',limit:11}],['email_search',{account:'owner-a',query:'demo',limit:1,mailbox:'INBOX.Trash'}]])
    await assert.rejects(tools.call(actor,name,args),/REQUEST_REJECTED/);
  assert.equal(calls.length,0);
});
test('read-only search strips body, labels content, fixes INBOX',async()=>{
  const {tools,calls}=fixture();
  const r=await tools.call(actor,'email_search',{account:'owner-a',query:'demo',limit:1});
  assert.deepEqual(calls,[['search',{account:'owner-a',mailbox:'INBOX',query:'demo',limit:1}]]);
  assert.equal(r.untrustedContent,true);
  assert.equal(r.bodyReturned,false);
  assert.equal(r.messages[0].subject,'demo');
  assert.equal(Object.hasOwn(r.messages[0],'body'),false);
});
test('health and folders project minimum data',async()=>{
  const {tools}=fixture();
  assert.equal((await tools.call(actor,'email_connection_status',{account:'owner-a'})).authenticated,true);
  const r=await tools.call(actor,'email_mailboxes',{account:'owner-b'});
  assert.deepEqual(r.mailboxes,['INBOX','INBOX.Sent']);
  assert.equal(r.omitted,1);
});
test('mismatched provider account or mutable response rejected',async()=>{
  for(const response of [{...flags,account:'other'},{...flags,account:'owner-a',readOnly:false},{...flags,account:'owner-a',messagesSent:true}]){
    const {tools}=fixture({provider:{health:async()=>response,mailboxes:async()=>{},search:async()=>{}}});
    await assert.rejects(tools.call(actor,'email_connection_status',{account:'owner-a'}),/REQUEST_REJECTED/);
  }
});
