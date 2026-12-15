import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonFileStore } from "../../../packages/persistence-core/src/file-store.mjs";
import { planHiddenInstitutionalEnrollment as plan, applyHiddenInstitutionalEnrollment as apply, evaluateHiddenInstitutionalReply as evaluate, HIDDEN_ENROLLMENT_APPROVAL as APPROVAL } from "../src/zuni-institutional-hidden-enrollment.mjs";
const tenantId="component.tenant.synthetic";
const principalId="component.principal."+"a".repeat(32);
const at="2026-12-14T00:00:00.000Z";
const actor={principal:{id:"synthetic-provisioner",tenantId,status:"active",scopes:["saas:provision"]}};
const tenantContext={source:"verified-institutional-tenant",tenantId,organizationId:"component.organization.synthetic",slug:"synthetic",displayName:"Synthetic Institution"};
const channel={source:"verified-existing-backend-registry",channel:"HIDDEN",provider:"meta",providerVerified:true,uniquePhoneBinding:true,phoneNumberId:"123456789",wabaId:"987654321"};
const input={actor,tenantContext,principalId,channel,at};
const state=()=>({revision:1,collections:{"saas.federatedPrincipals":{p:{tenantId,principalId,provider:"unico",status:"active"}}}});
test("plans first enrollment without changing snapshot, billing or credentials",()=>{
 const s=state(), original=structuredClone(s), p=plan({...input,state:s});
 assert.equal(p.ok,true); assert.equal(p.records.length,6); assert.deepEqual(s,original);
 assert.equal(p.writesExecuted,false); assert.equal(p.chargeExecuted,false);
 assert.ok(p.records.every(r=>!/(subscription|entitlement|credential|provisioningJobs|accessGrants)/i.test(r.collection)));
 assert.equal(evaluate({state:s,tenantId,principalId,channel}).allowed,false);
});
test("rejects unauthenticated tenant, read-only actor, other channels and unverified evidence",()=>{
 const s=state();
 for(const patch of [{actor:{principal:{...actor.principal,scopes:["saas:access:delegate"]}}},{actor:{principal:{...actor.principal,tenantId:"component.tenant.other"}}},{channel:{...channel,channel:"5001"}},{channel:{...channel,providerVerified:false}},{tenantContext:{...tenantContext,source:"browser"}}]){
  assert.equal(plan({...input,...patch,state:s}).ok,false);
 }
});
test("refuses foreign phone binding, suspended tenant and existing product grant",()=>{
 for(const [collection,record] of [["saas.channelBindings",{phoneNumberId:channel.phoneNumberId,tenantId:"component.tenant.other"}],["saas.tenants",{tenantId,organizationId:tenantContext.organizationId,slug:tenantContext.slug,status:"suspended"}],["saas.accessGrants",{tenantId,principalId,productId:"zuni",status:"revoked"}]]){
  const s=state();s.collections[collection]={[tenantId]:record};
  assert.equal(plan({...input,state:s}).ok,false);
 }
});
test("real temporary persistence: explicit pinned approval, atomic enrollment, no billing, narrow access and replay",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"zuni-institutional-test-"));
 try{
  const store=createJsonFileStore({filePath:join(dir,"synthetic.json"),fsync:false});
  await store.transaction(tx=>tx.put("saas.federatedPrincipals","p",state().collections["saas.federatedPrincipals"].p));
  const before=await store.read(), p=plan({...input,state:before});
  const args={...input,store,approval:APPROVAL,expectedPlanHash:p.planHash,expectedRevision:p.revision,writeEnabled:true};
  assert.equal((await apply({...args,writeEnabled:false})).ok,false);
  assert.equal((await apply({...args,expectedPlanHash:"b".repeat(64)})).ok,false);
  assert.deepEqual(await store.read(),before);
  const result=await apply(args);assert.equal(result.ok,true);assert.equal(result.recordCount,6);
  const after=await store.read();assert.equal(after.revision,before.revision+1);
  assert.equal(Object.keys(after.collections["saas.zuniInstitutionalEnrollmentAudit"]).length,1);
  assert.equal(after.collections["saas.subscriptions"],undefined);
  assert.equal(after.collections["saas.accessGrants"],undefined);
  const ctx={state:after,tenantId,principalId,channel};
  assert.equal(evaluate(ctx).allowed,true);
  assert.equal(evaluate({...ctx,channel:{...channel,channel:"6610"}}).allowed,false);
  assert.equal(evaluate({...ctx,channel:{...channel,phoneNumberId:"123456780"}}).allowed,false);
  assert.equal(evaluate({...ctx,tenantId:"component.tenant.other"}).allowed,false);
  const suspended=structuredClone(after);Object.values(suspended.collections["saas.memberships"])[0].status="revoked";
  assert.equal(evaluate({...ctx,state:suspended}).allowed,false);
  const conflict=structuredClone(after);conflict.collections["saas.channelBindings"]={foreign:{phoneNumberId:channel.phoneNumberId,tenantId:"component.tenant.other"}};
  assert.equal(evaluate({...ctx,state:conflict}).allowed,false);
  const again=plan({...input,state:after});assert.equal(again.reason,"already_enrolled");assert.equal(again.records.length,0);
  assert.equal((await apply(args)).ok,false);
  assert.deepEqual(await store.read(),after);
 }finally{await rm(dir,{recursive:true,force:true})}
});
