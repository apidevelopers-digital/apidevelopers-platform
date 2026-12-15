import {createHash} from "node:crypto";

const SESSION_URL="https://unico.sitedauni.com/operator/v1/session/me";
const PROVIDER_URL="https://unico.sitedauni.com/operator/v1/whatsapp/control/hidden/enrollment-evidence";
const clean=v=>typeof v==="string"?v.trim():"";
const digits=v=>typeof v==="string"&&/^[0-9]{5,32}$/.test(v);

// Internal adapter for a trusted administrative caller. It must receive a
// current operator session from an approved, authenticated server-side flow.
// Never mint a session, accept a signing root, or obtain a token from logs/chat.
// The provider verifier is bound by the server to the existing installed
// Hidden registry and live Meta GET checks, not to request-supplied evidence.
export function createHiddenEnrollmentEvidenceVerifier({expectedOperatorEmail,verifyProvider,fetchImpl=globalThis.fetch,now=Date.now}={}){
 const readProvider=verifyProvider??(async token=>{
  const response=await fetchImpl(PROVIDER_URL,{method:"GET",headers:{authorization:"Bearer "+token,accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(65000)});
  if(response?.ok!==true||response.status!==200||response.redirected===true||(response.url&&response.url!==PROVIDER_URL))return null;
  return response.json();
 });
 const expected=clean(expectedOperatorEmail).toLowerCase();
 if(!expected.includes("@")||typeof readProvider!=="function"||typeof fetchImpl!=="function"||typeof now!=="function")
  throw new TypeError("Hidden evidence dependencies required");
 return async function verifyEvidence(context){
  try{
   if(!context||typeof context!=="object"||Object.keys(context).join(",")!=="sessionToken")return null;
   const token=clean(context.sessionToken);
   if(token.length>8192||!/^uj1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return null;
   const response=await fetchImpl(SESSION_URL,{method:"GET",headers:{authorization:"Bearer "+token,accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)});
   if(response?.ok!==true||response.status!==200||response.redirected===true)return null;
   if(response.url&&response.url!==SESSION_URL)return null;
   const session=await response.json();
   const email=clean(session?.operator?.email).toLowerCase(),expires=Date.parse(session?.expiresAt);
   if(session?.ok!==true||session.release!=="uni-janela-backend-session-v1"||session.secretsExposed!==false||email!==expected||
      !Number.isFinite(expires)||expires<=now()||expires-now()>43260000)return null;
   const e=await readProvider(token);
   if(e?.ok!==true||e.source!=="verified-existing-backend-registry"||e.channel!=="HIDDEN"||e.provider!=="meta"||
      e.providerVerified!==true||e.uniquePhoneBinding!==true||!digits(e.phoneNumberId)||!digits(e.wabaId)||
      e.writesExecuted!==false||e.messagesSent!==false||e.secretsExposed!==false||expires<=now())return null;
   return Object.freeze({sessionVerified:true,operatorVerified:true,
    verifiedSubjectRef:createHash("sha256").update(email,"utf8").digest("hex"),
    verifiedChannel:Object.freeze({ok:true,source:e.source,channel:"HIDDEN",provider:"meta",providerVerified:true,uniquePhoneBinding:true,
      phoneNumberId:e.phoneNumberId,wabaId:e.wabaId,writesExecuted:false,messagesSent:false,secretsExposed:false})});
  }catch{return null}
 };
}
