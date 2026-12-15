import test from "node:test";
import assert from "node:assert/strict";
import {planCanonicalHiddenEnrollment as plan,applyCanonicalHiddenEnrollment as apply} from "../src/zuni-hidden-canonical-enrollment-plan.mjs";
import {evaluateHiddenInstitutionalReply as evaluate} from "../src/zuni-institutional-hidden-enrollment.mjs";
const tenantId="component.tenant.apidevelopers-digital";
const state=()=>({revision:9,collections:{"saas.tenants":{[tenantId]:{tenantId,organizationId:"component.organization.apidevelopers-digital",slug:"apidevelopers-digital",displayName:"Synthetic institution",status:"active"}},"saas.federatedPrincipals":{legacy:{principalId:"component.principal."+"b".repeat(32),tenantId:"component.tenant.legacy",provider:"unico",status:"active"}}}});
const actor={role:"client",principal:{id:"synthetic-tenant-provisioner",tenantId,status:"active",scopes:["saas:provision"]}};
const verifiedChannel={source:"verified-existing-backend-registry",channel:"HIDDEN",provider:"meta",providerVerified:true,uniquePhoneBinding:true,phoneNumberId:"123456789",wabaId:"987654321"};
const input={actor,configuredTenantId:tenantId,verifiedSubjectRef:"a".repeat(64),verifiedChannel,at:"2026-12-15T00:00:00.000Z"};
test("plans missing canonical identity and dedicated grant together without touching legacy records",()=>{
 const s=state(),before=structuredClone(s),p=plan({...input,state:s});
 assert.equal(p.ok,true);assert.equal(p.records.length,6);assert.equal(p.records[0].collection,"saas.federatedPrincipals");
 assert.ok(p.records.every(r=>!/(subscriptions|entitlements|api_keys|accessGrants|credentials|provisioningJobs)/.test(r.collection)));
 assert.deepEqual(s,before);assert.equal(p.writesExecuted,false);
 assert.equal(plan({...input,state:s}).planHash,p.planHash);
 const next=structuredClone(s);
 for(const r of p.records)(next.collections[r.collection]??={})[r.id]=r.value;
 assert.equal(evaluate({state:next,tenantId,principalId:p.principalId,channel:verifiedChannel}).allowed,true);
 assert.equal(plan({...input,state:next}).records.length,0);
 assert.equal(evaluate({state:next,tenantId,principalId:p.principalId,channel:{...verifiedChannel,channel:"6610"}}).allowed,false);
 const principal=next.collections["saas.federatedPrincipals"][p.records[0].id];principal.status="revoked";
 assert.equal(plan({...input,state:next}).ok,false);
});
test("denies missing tenant, delegated actor, broader scopes, unverified subject and channel",()=>{
 for(const patch of [{configuredTenantId:"component.tenant.legacy"},{actor:{...actor,role:"service"}},{actor:{...actor,principal:{...actor.principal,scopes:["saas:provision","admin:*"]}}},{verifiedSubjectRef:"not-verified"},{verifiedChannel:{...verifiedChannel,providerVerified:false}},{verifiedChannel:{...verifiedChannel,channel:"5001"}}])assert.equal(plan({...input,state:state(),...patch}).ok,false);
 const s=state();s.collections["saas.tenants"][tenantId].status="suspended";
 assert.equal(plan({...input,state:s}).ok,false);
});

test("canonical identity and grant commit atomically in temporary persistence; stale approval and replay are denied",async()=>{
 const {mkdtemp,rm}=await import("node:fs/promises");
 const {tmpdir}=await import("node:os");
 const {join}=await import("node:path");
 const {createJsonFileStore}=await import("../../../packages/persistence-core/src/file-store.mjs");
 const dir=await mkdtemp(join(tmpdir(),"zuni-canonical-test-"));
 try{
  const store=createJsonFileStore({filePath:join(dir,"state.json"),fsync:false});
  await store.transaction(tx=>{for(const [collection,records] of Object.entries(state().collections))for(const [id,value] of Object.entries(records))tx.put(collection,id,value,{ifAbsent:true})});
  const before=await store.read(),p=plan({...input,state:before});
  assert.equal(p.ok,true);
  const args={...input,store,writeEnabled:true,approval:"IGOR_APROVA_VINCULO_INSTITUCIONAL_HIDDEN_V1",expectedPlanHash:p.planHash,expectedRevision:p.revision};
  for(const patch of [{writeEnabled:false},{approval:"wrong"},{expectedPlanHash:"c".repeat(64)},{expectedRevision:p.revision+1},{actor:{...actor,role:"service"}}])assert.equal((await apply({...args,...patch})).ok,false);
  assert.deepEqual(await store.read(),before);
  const result=await apply(args);assert.equal(result.ok,true);assert.equal(result.recordCount,6);
  const after=await store.read();assert.equal(after.revision,before.revision+1);
  assert.deepEqual(after.collections["saas.federatedPrincipals"].legacy,before.collections["saas.federatedPrincipals"].legacy);
  assert.equal(Object.keys(after.collections["saas.zuniInstitutionalEnrollmentAudit"]).length,1);
  for(const key of ["api_keys","saas.accessGrants","saas.subscriptions","saas.entitlements"])assert.equal(after.collections[key],undefined);
  assert.equal(evaluate({state:after,tenantId,principalId:p.principalId,channel:verifiedChannel}).allowed,true);
  assert.equal((await apply(args)).ok,false);
  assert.deepEqual(await store.read(),after);
 }finally{await rm(dir,{recursive:true,force:true})}
});
