import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMissionEngine } from './mission-engine.mjs';
const a = { tenantId: 'a', userId: 'one' };
const b = { tenantId: 'b', userId: 'one' };
const c = { tenantId: 'a', userId: 'two' };
test('preview is inert and cannot modify internal plan', () => {
  const e = createMissionEngine();
  const m = e.create(a, 'email.review');
  assert.equal(m.realExecution, false);
  m.steps.push('send');
  assert.deepEqual(e.preview(a,m.id).steps,
    ['email.search','email.summarize','email.draft.preview']);
  assert.equal(e.execute, undefined);
  assert.equal(e.approve, undefined);
});
test('tenant and user isolation', () => {
  const e = createMissionEngine();
  const m = e.create(a,'email.review');
  for (const actor of [b,c]) {
    for (const method of ['preview','status','stop'])
      assert.throws(() => e[method](actor,m.id), /NOT_FOUND/);
  }
  assert.throws(() => e.status(null,m.id), /UNAUTHENTICATED/);
});
test('expired or stopped missions cannot be previewed', () => {
  let t = 100;
  const e = createMissionEngine({now: () => t});
  const m = e.create(a,'email.review',10);
  t = 110;
  assert.equal(e.status(a,m.id).state,'expired');
  assert.throws(() => e.preview(a,m.id), /MISSION_INACTIVE/);
  const n = e.create(a,'service.review');
  assert.equal(e.stop(a,n.id).state,'stopped');
  assert.throws(() => e.preview(a,n.id), /MISSION_INACTIVE/);
});
test('reject unknown objectives and invalid duration', () => {
  const e = createMissionEngine();
  for (const objective of ['email.send','__proto__','browser.click'])
    assert.throws(() => e.create(a,objective), /UNSUPPORTED_OBJECTIVE/);
  for (const ttl of [0,-1,Infinity,900001,1.5])
    assert.throws(() => e.create(a,'email.review',ttl), /INVALID_TTL/);
});
