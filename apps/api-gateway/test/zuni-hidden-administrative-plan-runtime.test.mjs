import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOperationalGateway } from "../src/operational-composition.mjs";
import { createHiddenAdministrativePlanRuntime } from "../src/zuni-hidden-administrative-plan-runtime.mjs";

test("Hidden read-only runtime uses existing authenticator, server session and provider evidence without a writer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hidden-runtime-test-"));
  const path = join(dir, "state.json");
  const adminKey = "synthetic-admin-runtime-test-only-".repeat(3);
  const tenantId = "component.tenant.apidevelopers-digital";
  const email = "operator@example.invalid";
  const now = Date.parse("2026-12-15T06:00:00.000Z");
  const token = "uj1.synthetic.signature";
  const headers = {authorization:"Bearer " + adminKey};
  try {
    const gateway = createOperationalGateway({stateFilePath:path,adminKey});
    await gateway.store.transaction(tx => tx.put("saas.tenants",tenantId,{
      tenantId,organizationId:"component.organization.apidevelopers-digital",
      slug:"apidevelopers-digital",displayName:"Synthetic institution",status:"active",
    },{ifAbsent:true}));
    const before = await readFile(path,"utf8");
    let resolved = 0, sessionReads = 0, providerReads = 0;
    let currentToken = token, currentEmail = email, providerChannel = "HIDDEN";
    const runtime = createHiddenAdministrativePlanRuntime({
      gateway,configuredTenantId:tenantId,expectedOperatorEmail:email,now:()=>now,
      getAuthenticatedOperatorSession:async()=>{resolved++;return currentToken;},
      fetchImpl:async(url,options)=>{
        sessionReads++;
        assert.equal(url,"https://unico.sitedauni.com/operator/v1/session/me");
        assert.equal(options.method,"GET");
        assert.equal(options.headers.authorization,"Bearer "+token);
        assert.equal(options.redirect,"error");
        return {ok:true,status:200,json:async()=>({
          ok:true,operator:{email:currentEmail},expiresAt:new Date(now+60000).toISOString(),
          release:"uni-janela-backend-session-v1",secretsExposed:false,
        })};
      },
      verifyExistingProvider:async()=>{
        providerReads++;
        return {ok:true,source:"verified-existing-backend-registry",channel:providerChannel,
          provider:"meta",providerVerified:true,uniquePhoneBinding:true,
          phoneNumberId:"123456789",wabaId:"987654321",
          writesExecuted:false,messagesSent:false,secretsExposed:false};
      },
    });
    assert.equal(runtime.apply,undefined);
    assert.equal((await runtime.plan({headers:{}})).reason,"institutional_administrator_required");
    assert.equal((await runtime.plan({headers,sessionToken:token})).reason,"unexpected_plan_input");
    assert.deepEqual([resolved,sessionReads,providerReads],[0,0,0]);
    currentToken = "";
    assert.equal((await runtime.plan({headers})).ok,false);
    assert.deepEqual([resolved,sessionReads,providerReads],[1,0,0]);
    currentToken = token;
    currentEmail = "different@example.invalid";
    assert.equal((await runtime.plan({headers})).ok,false);
    assert.equal(providerReads,0);
    currentEmail = email;
    providerChannel = "6610";
    assert.equal((await runtime.plan({headers})).ok,false);
    providerChannel = "HIDDEN";
    const plan = await runtime.plan({headers});
    assert.equal(plan.ok,true);
    assert.equal(plan.recordCount,6);
    assert.match(plan.planHash,/^[a-f0-9]{64}$/);
    assert.equal(plan.writesExecuted,false);
    assert.equal(plan.chargeExecuted,false);
    assert.equal(plan.messagesSent,false);
    assert.equal(plan.secretsExposed,false);
    assert.equal(plan.records,undefined);
    assert.doesNotMatch(JSON.stringify(plan),/synthetic\.signature|operator@example\.invalid|123456789|987654321/);
    assert.equal(await readFile(path,"utf8"),before);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test("default provider transport uses the same verified session, exact fixed backend path, and fails closed",async()=>{
 const {createHiddenEnrollmentEvidenceVerifier}=await import("../src/zuni-hidden-enrollment-evidence-verifier.mjs");
 const token="uj1.synthetic.signature", email="operator@example.invalid", time=Date.parse("2026-12-15T06:00:00Z");
 const urls=["https://unico.sitedauni.com/operator/v1/session/me","https://unico.sitedauni.com/operator/v1/whatsapp/control/hidden/enrollment-evidence"];
 let calls=[],providerStatus=200,redirected=false,channel="HIDDEN";
 const verify=createHiddenEnrollmentEvidenceVerifier({expectedOperatorEmail:email,now:()=>time,
  fetchImpl:async(url,opt)=>{
   calls.push(url);assert.ok(urls.includes(url));assert.equal(opt.method,"GET");
   assert.equal(opt.headers.authorization,"Bearer "+token);assert.equal(opt.redirect,"error");assert.equal(opt.cache,"no-store");
   if(url===urls[0])return {ok:true,status:200,url,json:async()=>({ok:true,operator:{email},expiresAt:new Date(time+120000).toISOString(),release:"uni-janela-backend-session-v1",secretsExposed:false})};
   return {ok:providerStatus===200,status:providerStatus,url,redirected,json:async()=>({ok:true,source:"verified-existing-backend-registry",channel,provider:"meta",providerVerified:true,uniquePhoneBinding:true,phoneNumberId:"123456789",wabaId:"987654321",writesExecuted:false,messagesSent:false,secretsExposed:false})};
  }});
 const evidence=await verify({sessionToken:token});assert.equal(evidence.sessionVerified,true);assert.equal(evidence.verifiedChannel.channel,"HIDDEN");assert.deepEqual(calls,urls);
 assert.doesNotMatch(JSON.stringify(evidence),/synthetic\\.signature|operator@example\\.invalid/);
 providerStatus=423;assert.equal(await verify({sessionToken:token}),null);
 providerStatus=200;redirected=true;assert.equal(await verify({sessionToken:token}),null);
 redirected=false;channel="6610";assert.equal(await verify({sessionToken:token}),null);
 calls=[];assert.equal(await verify({sessionToken:"invalid"}),null);assert.deepEqual(calls,[]);
});
