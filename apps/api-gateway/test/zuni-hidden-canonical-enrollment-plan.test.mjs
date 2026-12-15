import test from "node:test";
import assert from "node:assert/strict";
import {planCanonicalHiddenEnrollment as plan} from "../src/zuni-hidden-canonical-enrollment-plan.mjs";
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
