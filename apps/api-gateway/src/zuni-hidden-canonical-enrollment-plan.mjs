import {createHash} from "node:crypto";
import {planHiddenInstitutionalEnrollment,isHiddenEnrollmentAdministrator} from "./zuni-institutional-hidden-enrollment.mjs";
const digest=v=>createHash("sha256").update(v,"utf8").digest("hex");
const deny=reason=>Object.freeze({ok:false,reason,writesExecuted:false,chargeExecuted:false,messagesSent:false});
const collection="saas.federatedPrincipals";
// Internal dry-run only. The caller must authenticate the actor and derive the
// subject from a verified Unico session, and verify the existing provider.
// No HTTP route, credential issuance, or production writer is attached here.
export function planCanonicalHiddenEnrollment({state,actor,configuredTenantId,verifiedSubjectRef,verifiedChannel,at,administrative=false}={}){
 if(!state?.collections||!Number.isSafeInteger(state.revision))return deny("state_invalid");
 const p=actor?.principal;
 if(administrative===true){
  if(!isHiddenEnrollmentAdministrator(actor))return deny("institutional_administrator_required");
 }else if(actor?.role!=="client"||!p?.id||p.tenantId!==configuredTenantId||p.status!=="active"||!Array.isArray(p.scopes)||p.scopes.length!==1||p.scopes[0]!=="saas:provision")return deny("tenant_bound_provisioner_required");
 const tenants=Object.values(state.collections["saas.tenants"]??{}).filter(x=>x.slug==="apidevelopers-digital");
 const tenant=tenants[0];
 if(tenants.length!==1||tenant?.tenantId!==configuredTenantId||tenant?.status!=="active"||!tenant.organizationId||state.collections["saas.tenants"]?.[configuredTenantId]?.tenantId!==configuredTenantId)return deny("canonical_active_tenant_required");
 if(typeof verifiedSubjectRef!=="string"||!/^[a-f0-9]{64}$/.test(verifiedSubjectRef)||typeof at!=="string")return deny("verified_subject_required");
 const hash=digest(configuredTenantId+"\0unico\0"+verifiedSubjectRef);
 const principalId="component.principal."+hash.slice(0,32);
 const id="component.federated-principal."+hash;
 const principals=state.collections[collection]??{};
 const old=principals[id];
 const matches=Object.entries(principals).filter(([,x])=>x.principalId===principalId||x.externalSubjectHash===hash);
 if(matches.length>1||matches.some(([k])=>k!==id))return deny("canonical_principal_conflict");
 if(old&&(old.federatedPrincipalId!==id||old.principalId!==principalId||old.tenantId!==configuredTenantId||old.provider!=="unico"||old.externalSubjectHash!==hash||old.status!=="active"||old.subjectType!=="unico_subject_ref"))return deny("canonical_principal_conflict");
 const identity={federatedPrincipalId:id,principalId,tenantId:configuredTenantId,provider:"unico",externalSubjectHash:hash,subjectType:"unico_subject_ref",status:"active",createdAt:at};
 const snapshot=structuredClone(state);
 if(!old)(snapshot.collections[collection]??={})[id]=identity;
 const enrollment=planHiddenInstitutionalEnrollment({state:snapshot,actor,tenantContext:{source:"verified-institutional-tenant",tenantId:tenant.tenantId,organizationId:tenant.organizationId,slug:tenant.slug,displayName:tenant.displayName},principalId,channel:verifiedChannel,at,administrative});
 if(!enrollment.ok)return enrollment;
 const records=[...(!old?[{collection,id,value:identity}]:[]),...enrollment.records];
 const payload={revision:state.revision,actorId:p.id,authority:administrative===true?"institutional-administrator":"tenant-provisioner",tenantId:configuredTenantId,principalId,workspaceId:enrollment.workspaceId,at,records};
 return Object.freeze({ok:true,reason:records.length?"canonical_enrollment_ready":"already_enrolled",...payload,planHash:digest(JSON.stringify(payload)),writesExecuted:false,chargeExecuted:false,messagesSent:false});
}

// Internal transactional primitive. No HTTP exposure; callers must provide
// independently authenticated actor and server-verified subject/channel evidence.
export async function applyCanonicalHiddenEnrollment({store,actor,configuredTenantId,verifiedSubjectRef,verifiedChannel,at,approval,expectedPlanHash,expectedRevision,writeEnabled=false,administrative=false}={}){
 if(writeEnabled!==true||approval!=="IGOR_APROVA_VINCULO_INSTITUCIONAL_HIDDEN_V1"||typeof expectedPlanHash!=="string"||!/^[a-f0-9]{64}$/.test(expectedPlanHash)||!Number.isSafeInteger(expectedRevision))return deny("explicit_plan_approval_required");
 if(typeof store?.read!=="function"||typeof store?.transaction!=="function")return deny("store_required");
 const plan=planCanonicalHiddenEnrollment({state:await store.read(),actor,configuredTenantId,verifiedSubjectRef,verifiedChannel,at,administrative});
 if(!plan.ok)return plan;
 if(plan.planHash!==expectedPlanHash||plan.revision!==expectedRevision)return deny("approved_plan_changed");
 if(!plan.records.length)return Object.freeze({...deny("already_enrolled"),ok:true});
 try{
  const committed=await store.transaction(tx=>{
   for(const record of plan.records)tx.put(record.collection,record.id,record.value,{ifAbsent:true});
   tx.put("saas.zuniInstitutionalEnrollmentAudit",plan.planHash,{action:"zuni.institutional.hidden.canonical.enrolled",actorId:plan.actorId,authority:plan.authority,tenantId:plan.tenantId,workspaceId:plan.workspaceId,principalId:plan.principalId,planHash:plan.planHash,at,recordCount:plan.records.length,chargeExecuted:false,messagesSent:false},{ifAbsent:true});
   return {recordCount:plan.records.length};
  },{expectedRevision});
  return Object.freeze({ok:true,reason:"enrolled",revision:committed.revision,recordCount:committed.result.recordCount,writesExecuted:true,chargeExecuted:false,messagesSent:false});
 }catch{
  // A storage failure after atomic rename can leave commit status uncertain.
  return Object.freeze({ok:false,reason:"enrollment_transaction_requires_reconciliation",writesExecuted:null,chargeExecuted:false,messagesSent:false});
 }
}
