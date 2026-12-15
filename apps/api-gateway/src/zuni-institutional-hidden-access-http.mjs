import { createHash } from "node:crypto";
import { evaluateHiddenInstitutionalReply } from "./zuni-institutional-hidden-enrollment.mjs";

export const HIDDEN_INSTITUTIONAL_ACCESS_SCOPE="saas:zuni:hidden:access";
export const HIDDEN_INSTITUTIONAL_ACCESS_PATH="/v1/saas/zuni/institutional/hidden/reply-access";
const digits = v => typeof v==="string"&&/^[0-9]{5,32}$/.test(v);
const header=(headers,name)=>String(Object.entries(headers??{}).find(([k])=>k.toLowerCase()===name)?.[1]??"").trim();
const result=(status,allowed,reason)=>({status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"},body:JSON.stringify({allowed,reason,channel:"HIDDEN",permission:"zuni:channel:hidden:manual-reply",writesExecuted:false,secretsExposed:false})});
export function createHiddenInstitutionalAccessApp({authenticator,store,enabled=false,institutionalTenantId}={}){
  if(typeof authenticator?.authenticate!=="function"||typeof store?.read!=="function")throw new TypeError("institutional access dependencies required");
  return Object.freeze({async handleRequest({method="GET",url="/",headers={},body=""}={}){
    if(new URL(url,"http://api-gateway.local").pathname!==HIDDEN_INSTITUTIONAL_ACCESS_PATH)return null;
    if(method.toUpperCase()!=="POST")return result(405,false,"method_not_allowed");
    try{
      const actor=await authenticator.authenticate(headers);
      if(!actor)return result(401,false,"unauthorized");
      const p=actor.principal;
      if(actor.role!=="client"||!p?.id||p.status!=="active"||!Array.isArray(p.scopes)||p.scopes.length!==1||p.scopes[0]!==HIDDEN_INSTITUTIONAL_ACCESS_SCOPE||!p.tenantId||p.tenantId!==institutionalTenantId)return result(403,false,"institutional_credential_scope_forbidden");
      if(enabled!==true)return result(423,false,"institutional_access_disabled");
      const subjectRef=header(headers,"x-delegated-subject-ref").toLowerCase();
      if(!/^[a-f0-9]{64}$/.test(subjectRef))return result(400,false,"delegated_subject_ref_required");
      let input;
      try{input=typeof body==="string"?JSON.parse(body):body}catch{return result(400,false,"invalid_json")}
      if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!=="channel,phoneNumberId,wabaId"||input.channel!=="HIDDEN"||!digits(input.phoneNumberId)||!digits(input.wabaId))return result(400,false,"hidden_channel_context_invalid");
      const digest=createHash("sha256").update(p.tenantId+"\0unico\0"+subjectRef,"utf8").digest("hex");
      const principalId="component.principal."+digest.slice(0,32);
      const state=await store.read();
      const tenant=state?.collections?.["saas.tenants"]?.[institutionalTenantId];
      if(tenant?.tenantId!==institutionalTenantId||tenant?.slug!=="apidevelopers-digital"||tenant?.status!=="active")return result(403,false,"institutional_tenant_inactive");
      const principal=state?.collections?.["saas.federatedPrincipals"]?.["component.federated-principal."+digest];
      if(principal?.principalId!==principalId||principal?.externalSubjectHash!==digest||principal?.provider!=="unico"||principal?.tenantId!==p.tenantId||principal?.status!=="active")return result(403,false,"institutional_principal_inactive");
      const decision=evaluateHiddenInstitutionalReply({state,tenantId:p.tenantId,principalId,channel:{source:"authenticated-backend-registry",channel:"HIDDEN",provider:"meta",phoneNumberId:input.phoneNumberId,wabaId:input.wabaId,uniquePhoneBinding:true}});
      return result(decision.allowed===true?200:403,decision.allowed===true,decision.reason??null);
    }catch{return result(503,false,"institutional_access_unavailable")}
  }});
}
