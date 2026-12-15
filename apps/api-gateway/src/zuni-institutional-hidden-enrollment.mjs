import { createHash } from "node:crypto";
import { createTenant, createWorkspace, createWorkspaceId, createSaasUser, createRole, createMembership, assertMembershipRoleBinding, assertRolePermission } from "@apidevelopers/contracts";

// A first-class, non-commercial institutional enrollment for an existing backend
// channel. This is NOT a fallback for SaaS access. It is deliberately not wired to
// HTTP in this candidate. Trusted actor, tenant and channel evidence MUST be
// supplied by the server, not by a browser or an unverified request payload.
export const HIDDEN_ENROLLMENT_APPROVAL = "IGOR_APROVA_VINCULO_INSTITUCIONAL_HIDDEN_V1";
const CHANNEL = "HIDDEN";
const PERMISSION = "zuni:channel:hidden:manual-reply";
const COLLECTION = "saas.zuniInstitutionalChannelGrants";
const AUDIT = "saas.zuniInstitutionalEnrollmentAudit";
const hash = value => createHash("sha256").update(JSON.stringify(value),"utf8").digest("hex");
const clean = v => String(v ?? "").trim();
const rows = (state,key) => Object.values(state?.collections?.[key] ?? {});
const get = (state,key,id) => Object.hasOwn(state?.collections?.[key] ?? {},id) ? state.collections[key][id] : null;
const active = x => x?.status === "active";
const numeric = v => /^[0-9]{5,32}$/.test(v);
const denied = reason => Object.freeze({ok:false,reason,writesExecuted:false,chargeExecuted:false,messagesSent:false});
const matches = (a,b,keys) => keys.every(k => JSON.stringify(a?.[k])===JSON.stringify(b?.[k]));
// Administrative enrollment is restricted to the canonical institution and a
// real administrator identity obtained by the internal authenticated caller.
export function isHiddenEnrollmentAdministrator(actor) {
  const p=actor?.principal;
  return actor?.role==="admin" && Boolean(clean(p?.id)) && p?.status==="active" &&
    Array.isArray(p.scopes) && p.scopes.length===1 && p.scopes[0]==="admin:*";
}
function validActor(actor, tenantId, tenantContext, administrative=false) {
  if(administrative===true) return isHiddenEnrollmentAdministrator(actor) &&
    tenantContext?.source==="verified-institutional-tenant" &&
    tenantContext.slug==="apidevelopers-digital" && tenantContext.tenantId===tenantId;
  return Boolean(clean(actor?.principal?.id) && actor.principal.tenantId===tenantId &&
    actor.principal.status==="active" && Array.isArray(actor.principal.scopes) &&
    actor.principal.scopes.includes("saas:provision"));
}
function channelEvidence(e) {
  return e?.source==="verified-existing-backend-registry" && e.channel===CHANNEL &&
    e.provider==="meta" && e.providerVerified===true && numeric(e.phoneNumberId) &&
    numeric(e.wabaId) && e.uniquePhoneBinding===true;
}
function fieldCheck(existing, expected, keys) {
  return !existing || matches(existing,expected,keys);
}
export function planHiddenInstitutionalEnrollment({state,actor,tenantContext,principalId,channel,at,administrative=false}={}) {
  try {
    const tenantId=tenantContext?.tenantId;
    if(!state?.collections || !Number.isSafeInteger(state.revision) || !validActor(actor,tenantId,tenantContext,administrative))
      return denied("provisioning_authority_required");
    if(tenantContext?.source!=="verified-institutional-tenant" || !tenantContext.organizationId)
      return denied("verified_tenant_required");
    if(!channelEvidence(channel)) return denied("verified_existing_hidden_channel_required");
    if(!/^component\.principal\.[a-f0-9]{32}$/.test(principalId ?? ""))return denied("operator_principal_required");
    const principals=rows(state,"saas.federatedPrincipals").filter(p=>p.principalId===principalId&&p.tenantId===tenantId&&p.provider==="unico");
    if(principals.length!==1||!active(principals[0]))return denied("operator_principal_not_active");
    const tenant=createTenant({tenantId,organizationId:tenantContext.organizationId,slug:tenantContext.slug,displayName:tenantContext.displayName,status:"active",createdAt:at});
    const tenantOld=get(state,"saas.tenants",tenantId);
    if(administrative===true && (!tenantOld || !active(tenantOld)))return denied("canonical_active_tenant_required");
    if(!fieldCheck(tenantOld,tenant,["tenantId","organizationId","slug","status"]))return denied("tenant_conflict");
    if(rows(state,"saas.tenants").some(t=>t.slug===tenant.slug&&t.tenantId!==tenantId))return denied("tenant_slug_conflict");
    const workspaceId=createWorkspaceId(tenant.slug,"raiden-hidden");
    const workspace=createWorkspace({workspaceId,tenantId,productId:"zuni",slug:"raiden-hidden",displayName:"Raiden Hidden",status:"active",createdAt:at});
    const workspaceOld=get(state,"saas.workspaces",workspaceId);
    if(!fieldCheck(workspaceOld,workspace,["workspaceId","tenantId","productId","slug","status"]))return denied("workspace_conflict");
    // No duplicate phone assignment, even if the other binding is disabled.
    // Canonical SaaS bindings store provider phone IDs, not the legacy alias.
    const overlaps=rows(state,"saas.channelBindings").filter(x=>x.phoneNumberId===channel.phoneNumberId||x.workspaceId===workspaceId);
    if(overlaps.some(x=>!active(x)||x.tenantId!==tenantId||x.workspaceId!==workspaceId||
      x.productId!=="zuni"||x.provider!=="meta"||x.phoneNumberId!==channel.phoneNumberId||x.wabaId!==channel.wabaId))
      return denied("existing_channel_binding_conflict");
    if(overlaps.length>1)return denied("ambiguous_channel_binding");
    const principalKey=hash(principalId).slice(0,32);
    const users=rows(state,"saas.users").filter(x=>x.principalId===principalId);
    if(users.length>1||users.some(x=>!active(x)))return denied("user_conflict");
    const user=users[0]??createSaasUser({userId:"component.user.zuni-"+principalKey,principalId,status:"active",createdAt:at});
    const userOld=get(state,"saas.users",user.userId);
    if(!fieldCheck(userOld,user,["userId","principalId","status"]))return denied("user_conflict");
    const role=createRole({roleId:"component.role.hidden-"+hash([tenantId,workspaceId]).slice(0,32),tenantId,workspaceId,scope:"workspace",key:"hidden-manual-operator",permissions:[PERMISSION],status:"active",createdAt:at});
    const roleOld=get(state,"saas.roles",role.roleId);
    if(!fieldCheck(roleOld,role,["roleId","tenantId","workspaceId","scope","key","permissions","status"]))return denied("role_conflict");
    const membership=createMembership({membershipId:"component.membership.hidden-"+hash([tenantId,workspaceId,principalId]).slice(0,32),tenantId,workspaceId,userId:user.userId,principalId,roleId:role.roleId,status:"active",createdAt:at});
    const memberships=rows(state,"saas.memberships").filter(x=>x.tenantId===tenantId&&x.workspaceId===workspaceId&&x.principalId===principalId);
    if(memberships.length>1||memberships.some(x=>!matches(x,membership,["membershipId","tenantId","workspaceId","userId","principalId","roleId","status"])))return denied("membership_conflict");
    const membershipOld=get(state,"saas.memberships",membership.membershipId);
    if(!fieldCheck(membershipOld,membership,["membershipId","tenantId","workspaceId","userId","principalId","roleId","status"]))return denied("membership_conflict");
    // Never replace, reactivate or broaden an existing commercial product grant.
    if(rows(state,"saas.accessGrants").some(x=>x.tenantId===tenantId&&x.principalId===principalId&&x.productId==="zuni"))
      return denied("existing_product_grant_requires_review");
    const grantId="component.institutional-channel-grant.hidden-"+hash([tenantId,workspaceId,principalId,channel.phoneNumberId]).slice(0,32);
    const grant={schemaVersion:1,grantId,tenantId,workspaceId,principalId,userId:user.userId,membershipId:membership.membershipId,roleId:role.roleId,
      productId:"zuni",channel:CHANNEL,provider:"meta",phoneNumberId:channel.phoneNumberId,wabaId:channel.wabaId,
      permission:PERMISSION,credentialSource:"existing_backend_registry",status:"active",createdAt:at};
    const grantKeys=Object.keys(grant).filter(k=>k!=="createdAt");
    const grants=rows(state,COLLECTION).filter(x=>x.phoneNumberId===channel.phoneNumberId||x.workspaceId===workspaceId);
    if(grants.some(x=>!matches(x,grant,grantKeys))||grants.length>1)return denied("institutional_grant_conflict");
    const grantOld=get(state,COLLECTION,grantId);
    if(!fieldCheck(grantOld,grant,grantKeys))return denied("institutional_grant_conflict");
    const records=[
      ["saas.tenants",tenantId,tenant,tenantOld],
      ["saas.workspaces",workspaceId,workspace,workspaceOld],
      ["saas.users",user.userId,user,userOld],
      ["saas.roles",role.roleId,role,roleOld],
      ["saas.memberships",membership.membershipId,membership,membershipOld],
      [COLLECTION,grantId,grant,grantOld],
    ].filter(x=>!x[3]).map(([collection,id,value])=>({collection,id,value}));
    const payload={revision:state.revision,actorId:actor.principal.id,tenantId,workspaceId,principalId,grantId,at,records};
    return Object.freeze({ok:true,reason:records.length?"enrollment_ready":"already_enrolled",...payload,planHash:hash(payload),
      writesExecuted:false,chargeExecuted:false,messagesSent:false});
  }catch{return denied("enrollment_contract_invalid")}
}
export async function applyHiddenInstitutionalEnrollment({store,actor,tenantContext,principalId,channel,at,approval,expectedPlanHash,expectedRevision,writeEnabled=false}={}) {
  // Not wired into the running gateway. No invocation in production is authorized
  // by this source alone. Approval must bind the reviewed plan and exact revision.
  if(writeEnabled!==true||approval!==HIDDEN_ENROLLMENT_APPROVAL||!/^[a-f0-9]{64}$/.test(expectedPlanHash??"")||!Number.isSafeInteger(expectedRevision))
    return denied("explicit_plan_approval_required");
  if(!validActor(actor,tenantContext?.tenantId))return denied("provisioning_authority_required");
  const state=await store.read();
  const plan=planHiddenInstitutionalEnrollment({state,actor,tenantContext,principalId,channel,at});
  if(!plan.ok)return plan;
  if(plan.planHash!==expectedPlanHash||plan.revision!==expectedRevision)return denied("approved_plan_changed");
  if(!plan.records.length)return Object.freeze({...denied("already_enrolled"),ok:true});
  try {
    const result=await store.transaction(tx=>{
      for(const r of plan.records)tx.put(r.collection,r.id,r.value,{ifAbsent:true});
      tx.put(AUDIT,plan.planHash,{action:"zuni.institutional.hidden.enrolled",actorId:plan.actorId,tenantId:plan.tenantId,workspaceId:plan.workspaceId,
        principalId:plan.principalId,grantId:plan.grantId,planHash:plan.planHash,at,recordCount:plan.records.length,chargeExecuted:false,messagesSent:false},{ifAbsent:true});
      return {recordCount:plan.records.length};
    },{expectedRevision});
    return {ok:true,reason:"enrolled",writesExecuted:true,recordCount:result.result.recordCount,chargeExecuted:false,messagesSent:false};
  }catch{return denied("enrollment_transaction_rejected")}
}
export function evaluateHiddenInstitutionalReply({state,tenantId,principalId,channel}={}) {
  // A dedicated institutional capability, not generic product access; no
  // fallback from a failed commercial grant. Call only with trusted context.
  const runtimeChannel = channel?.source==="authenticated-backend-registry" && channel.channel===CHANNEL && channel.provider==="meta" &&
    numeric(channel.phoneNumberId) && numeric(channel.wabaId) && channel.uniquePhoneBinding===true;
  if(!state?.collections||!tenantId||!principalId||!(channelEvidence(channel)||runtimeChannel))return {allowed:false,reason:"verified_channel_context_required"};
  const gs=rows(state,COLLECTION).filter(g=>g.tenantId===tenantId&&g.principalId===principalId&&g.channel===CHANNEL&&g.phoneNumberId===channel.phoneNumberId&&g.wabaId===channel.wabaId);
  if(gs.length!==1||!active(gs[0]))return {allowed:false,reason:"institutional_grant_missing_or_inactive"};
  const g=gs[0], t=get(state,"saas.tenants",tenantId), w=get(state,"saas.workspaces",g.workspaceId), u=get(state,"saas.users",g.userId), m=get(state,"saas.memberships",g.membershipId), r=get(state,"saas.roles",g.roleId);
  const ps=rows(state,"saas.federatedPrincipals").filter(p=>p.tenantId===tenantId&&p.principalId===principalId&&p.provider==="unico");
  if(g.permission!==PERMISSION||g.productId!=="zuni"||g.provider!=="meta"||g.credentialSource!=="existing_backend_registry"||
    ps.length!==1||!active(ps[0])||!active(t)||!active(w)||w.tenantId!==tenantId||w.productId!=="zuni"||w.slug!=="raiden-hidden"||
    !active(u)||u.principalId!==principalId||!active(m)||m.tenantId!==tenantId||m.workspaceId!==g.workspaceId||m.principalId!==principalId||m.userId!==g.userId||
    r?.scope!=="workspace"||r.workspaceId!==g.workspaceId||r.roleId!==g.roleId||!matches(r,{permissions:[PERMISSION]},["permissions"]))
    return {allowed:false,reason:"institutional_authority_mismatch"};
  try{assertMembershipRoleBinding(m,r);assertRolePermission(r,PERMISSION)}catch{return {allowed:false,reason:"institutional_role_denied"}}
  const overlaps=rows(state,"saas.channelBindings").filter(x=>x.phoneNumberId===channel.phoneNumberId||x.workspaceId===g.workspaceId);
  if(overlaps.length>1||overlaps.some(x=>!active(x)||x.tenantId!==tenantId||x.workspaceId!==g.workspaceId||x.productId!=="zuni"||x.provider!=="meta"||x.phoneNumberId!==channel.phoneNumberId||x.wabaId!==channel.wabaId))
    return {allowed:false,reason:"institutional_channel_conflict"};
  if(rows(state,COLLECTION).filter(x=>x.phoneNumberId===channel.phoneNumberId||x.workspaceId===g.workspaceId).length!==1)
    return {allowed:false,reason:"institutional_channel_conflict"};
  return {allowed:true,reason:null,permission:PERMISSION,channel:CHANNEL};
}
