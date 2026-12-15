import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createHiddenInstitutionalAccessApp as create,HIDDEN_INSTITUTIONAL_ACCESS_PATH as url} from "../src/zuni-institutional-hidden-access-http.mjs";
import {planHiddenInstitutionalEnrollment as plan} from "../src/zuni-institutional-hidden-enrollment.mjs";
const tenantId="component.tenant.apidevelopers-digital",subjectRef="a".repeat(64);
const digest=createHash("sha256").update(tenantId+"\0unico\0"+subjectRef).digest("hex");
const principalId="component.principal."+digest.slice(0,32);
const principal={principalId,externalSubjectHash:digest,tenantId,provider:"unico",status:"active"};
const state={revision:1,collections:{"saas.federatedPrincipals":{["component.federated-principal."+digest]:principal}}};
const body={channel:"HIDDEN",phoneNumberId:"123456789",wabaId:"987654321"};
const actor={role:"client",principal:{id:"synthetic-hidden-access-key",tenantId,status:"active",scopes:["saas:zuni:hidden:access"]}};
const provisioner={role:"service",principal:{id:"synthetic-provisioner",tenantId,status:"active",scopes:["saas:provision"]}};
const enrollment=plan({state,actor:provisioner,tenantContext:{source:"verified-institutional-tenant",tenantId,organizationId:"component.organization.synthetic",slug:"apidevelopers-digital",displayName:"Synthetic"},principalId,channel:{...body,source:"verified-existing-backend-registry",provider:"meta",providerVerified:true,uniquePhoneBinding:true},at:"2026-12-14T00:00:00.000Z"});
assert.equal(enrollment.ok,true);
const enrolled=structuredClone(state);
for(const r of enrollment.records)(enrolled.collections[r.collection]??={})[r.id]=r.value;
async function call({identity=actor,enabled=true,snapshot=enrolled,patch={}}={}){
 const app=create({authenticator:{authenticate:async()=>identity},store:{read:async()=>snapshot},enabled,institutionalTenantId:tenantId});
 return app.handleRequest({method:"POST",url,headers:{"x-delegated-subject-ref":subjectRef},body:JSON.stringify(body),...patch});
}
test("only a dedicated authenticated canonical-tenant credential and exact persisted grant can obtain Hidden manual authority",async()=>{
 const out=await call();assert.equal(out.status,200);assert.equal(JSON.parse(out.body).allowed,true);
 for(const input of [{identity:null},{identity:provisioner},{enabled:false},{snapshot:state},{patch:{body:JSON.stringify({...body,phoneNumberId:"123456780"})}},{patch:{body:JSON.stringify({...body,channel:"6610"})}},{patch:{body:JSON.stringify({...body,tenantId})}},{patch:{headers:{"x-delegated-subject-ref":"b".repeat(64)}}}]){
  const r=await call(input);assert.equal(JSON.parse(r.body).allowed,false);assert.notEqual(r.status,200);
 }
 assert.equal(JSON.parse(out.body).writesExecuted,false);
 assert.doesNotMatch(out.body,/123456789|987654321|component\.principal/);
});
test("revocation blocks access immediately and forged tenant header has no effect",async()=>{
 const s=structuredClone(enrolled);Object.values(s.collections["saas.zuniInstitutionalChannelGrants"])[0].status="revoked";
 assert.equal((await call({snapshot:s})).status,403);
 assert.equal((await call({identity:{...actor,principal:{...actor.principal,tenantId:"component.tenant.other"}},patch:{headers:{"x-delegated-subject-ref":subjectRef,"x-tenant-id":tenantId}}})).status,403);
});

test("legacy shared delegation, broader scope and noncanonical tenant cannot authorize",async()=>{
 for(const identity of [{role:"service",principal:{id:"backend-delegated",tenantId,status:"active",scopes:["saas:access:delegate"]}},{...actor,principal:{...actor.principal,scopes:["saas:zuni:hidden:access","saas:provision"]}},{...actor,principal:{...actor.principal,tenantId:"component.tenant.other"}}]) assert.equal((await call({identity})).status,403);
 const s=structuredClone(enrolled);s.collections["saas.tenants"][tenantId].slug="wrong";assert.equal((await call({snapshot:s})).status,403);
});
