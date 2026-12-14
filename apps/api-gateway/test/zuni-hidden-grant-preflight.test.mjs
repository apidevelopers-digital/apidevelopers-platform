import test from "node:test";
import assert from "node:assert/strict";
import {qualifyHiddenGrant} from "../src/zuni-hidden-grant-preflight.mjs";
const t = "tenant-test", w = "workspace-test", p = "principal-test";
const base = {tenantId:t,productId:"zuni",status:"active"};
function fixture(){return {collections:{
 "saas.tenants":[{tenantId:t,status:"active"}],
 "saas.federatedPrincipals":[{tenantId:t,principalId:p,provider:"unico",status:"active"}],
 "saas.channelBindings":[{...base,workspaceId:w,channelId:"HIDDEN",credentialRef:"synthetic-private"}],
 "saas.workspaces":[{...base,workspaceId:w}],
 "saas.memberships":[{tenantId:t,workspaceId:w,principalId:p,status:"active"}],
 "saas.subscriptions":[{...base,subscriptionId:"s",planId:"plan"}],
 "saas.entitlements":[{...base,workspaceId:w,subscriptionId:"s",sourcePlanId:"plan",entitlementId:"e",capability:"workspace-access"}],
 "saas.provisioningJobs":[{...base,workspaceId:w,subscriptionId:"s",status:"succeeded",entitlementIds:["e"]}],
 "saas.accessGrants":[]
}}}
const run = state => qualifyHiddenGrant({state,tenantId:t,principalId:p});
test("qualifies only isolated existing context, no mutation or secret output",()=>{const state=fixture(), before=JSON.stringify(state);const r=run(state);assert.equal(r.ready,true);assert.equal(r.writesExecuted,false);assert.equal(r.chargeExecuted,false);assert.equal(JSON.stringify(state),before);assert.equal(JSON.stringify(r).includes("synthetic-private"),false);});
test("denies missing membership",()=>{const state=fixture();state.collections["saas.memberships"]=[];assert.equal(run(state).reason,"membership_not_verified");});
test("denies shared workspace",()=>{const state=fixture();state.collections["saas.channelBindings"].push({...base,workspaceId:w,channelId:"PETERLE"});assert.equal(run(state).reason,"workspace_not_isolated");});
test("denies absent or ambiguous commercial context",()=>{const state=fixture();state.collections["saas.provisioningJobs"]=[];assert.equal(run(state).reason,"commercial_context_not_ready");const other=fixture();other.collections["saas.entitlements"].push({...other.collections["saas.entitlements"][0]});assert.equal(run(other).ready,false);});
test("does not use other tenant or alternate principal",()=>{const state=fixture();state.collections["saas.channelBindings"][0].tenantId="other";assert.equal(run(state).reason,"hidden_binding_missing_or_ambiguous");const other=fixture();other.collections["saas.federatedPrincipals"][0].provider="checkout-activation";assert.equal(run(other).reason,"identity_context_not_ready");});
test("denies any prior grant even pending or revoked",()=>{const state=fixture();state.collections["saas.accessGrants"].push({...base,principalId:p,status:"revoked"});assert.equal(run(state).reason,"existing_grant_requires_review");});
