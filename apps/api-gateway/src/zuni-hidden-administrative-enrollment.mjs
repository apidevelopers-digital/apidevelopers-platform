import {planCanonicalHiddenEnrollment,applyCanonicalHiddenEnrollment} from "./zuni-hidden-canonical-enrollment-plan.mjs";
import {isHiddenEnrollmentAdministrator} from "./zuni-institutional-hidden-enrollment.mjs";

const deny=reason=>Object.freeze({ok:false,reason,writesExecuted:false,chargeExecuted:false,messagesSent:false,secretsExposed:false});
const summarize=p=>p.ok?Object.freeze({ok:true,reason:p.reason,revision:p.revision,planHash:p.planHash,at:p.at,recordCount:p.records.length,writesExecuted:false,chargeExecuted:false,messagesSent:false,secretsExposed:false}):deny(p.reason);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);

// Internal orchestration only. No HTTP route or production credential issuer.
// The trusted verifyEvidence dependency must validate the actual Unico session
// and perform the live provider check. Raw subject/channel input is not accepted.
export function createHiddenAdministrativeEnrollment({authenticator,store,configuredTenantId,verifyEvidence,clock=()=>new Date().toISOString(),writeEnabled=false}={}){
 if(typeof authenticator?.authenticate!=="function"||typeof store?.read!=="function"||typeof verifyEvidence!=="function"||typeof clock!=="function"||!configuredTenantId)throw new TypeError("Hidden administrative enrollment dependencies required");
 async function resolve({headers,evidenceContext}){
  const actor=await authenticator.authenticate(headers??{});
  if(!isHiddenEnrollmentAdministrator(actor))return deny("institutional_administrator_required");
  const evidence=await verifyEvidence(evidenceContext);
  if(evidence?.sessionVerified!==true||evidence?.operatorVerified!==true||!hex(evidence.verifiedSubjectRef)||
     evidence?.verifiedChannel?.ok!==true||evidence.verifiedChannel.writesExecuted!==false||evidence.verifiedChannel.messagesSent!==false||evidence.verifiedChannel.secretsExposed!==false)
    return deny("verified_operator_and_provider_required");
  return {ok:true,actor,configuredTenantId,verifiedSubjectRef:evidence.verifiedSubjectRef,verifiedChannel:evidence.verifiedChannel,administrative:true};
 }
 return Object.freeze({
  async plan({headers,evidenceContext}={}){
   try{
    const ctx=await resolve({headers,evidenceContext});if(!ctx.ok)return ctx;
    return summarize(planCanonicalHiddenEnrollment({...ctx,state:await store.read(),at:clock()}));
   }catch{return deny("administrative_enrollment_unavailable")}
  },
  async apply({headers,evidenceContext,at,approval,expectedPlanHash,expectedRevision}={}){
   if(writeEnabled!==true||approval!=="IGOR_APROVA_VINCULO_INSTITUCIONAL_HIDDEN_V1"||!hex(expectedPlanHash)||!Number.isSafeInteger(expectedRevision))return deny("explicit_plan_approval_required");
   const age=Date.parse(clock())-Date.parse(at);
   if(!Number.isFinite(age)||age<0||age>600000)return deny("approved_plan_expired");
   try{
    const ctx=await resolve({headers,evidenceContext});if(!ctx.ok)return ctx;
    const verifiedAge=Date.parse(clock())-Date.parse(at);
    if(!Number.isFinite(verifiedAge)||verifiedAge<0||verifiedAge>600000)return deny("approved_plan_expired");
    return Object.freeze({...await applyCanonicalHiddenEnrollment({...ctx,store,at,approval,expectedPlanHash,expectedRevision,writeEnabled:true}),secretsExposed:false});
   }catch{return deny("administrative_enrollment_unavailable")}
  }
 });
}
