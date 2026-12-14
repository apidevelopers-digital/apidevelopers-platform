// Read-only qualification of an existing Hidden workspace. No provisioning or writes.
const rows = (state, key) => {
  const v = state?.collections?.[key];
  return v && typeof v === "object" ? Object.values(v) : [];
};
const isHidden = v => ["HIDDEN","HIDDEN_ARCHIVES","HIDDEN_ARQUIVES"].includes(String(v ?? "").trim().toUpperCase());
export function qualifyHiddenGrant({state, tenantId, principalId} = {}) {
  const checks = { tenantActive:false, principalActive:false, hiddenBindingUnique:false,
    workspaceActive:false, workspaceHiddenOnly:false, membershipActive:false,
    commercialReady:false, existingGrantAbsent:false };
  const result = reason => Object.freeze({ready:reason === "qualified", reason,
    checks:Object.freeze({...checks}), writesExecuted:false, chargeExecuted:false, secretsExposed:false});
  if (!tenantId || !principalId || !state?.collections) return result("context_required");
  const sameTenant = x => x?.tenantId === tenantId;
  const product = x => sameTenant(x) && x.productId === "zuni";
  const active = x => x?.status === "active";
  const tenants = rows(state,"saas.tenants").filter(x => sameTenant(x) && active(x));
  checks.tenantActive = tenants.length === 1;
  const principals = rows(state,"saas.federatedPrincipals").filter(x => sameTenant(x) && x.principalId === principalId && x.provider === "unico" && active(x));
  checks.principalActive = principals.length === 1;
  if (!checks.tenantActive || !checks.principalActive) return result("identity_context_not_ready");
  const channels = rows(state,"saas.channelBindings").filter(x => product(x) && active(x));
  const hidden = channels.filter(x => isHidden(x.channelId));
  checks.hiddenBindingUnique = hidden.length === 1;
  if (!checks.hiddenBindingUnique) return result("hidden_binding_missing_or_ambiguous");
  const workspaceId = hidden[0].workspaceId;
  const workspaces = rows(state,"saas.workspaces").filter(x => product(x) && x.workspaceId === workspaceId && active(x));
  checks.workspaceActive = workspaces.length === 1;
  checks.workspaceHiddenOnly = channels.filter(x => x.workspaceId === workspaceId).length === 1;
  if (!checks.workspaceActive || !checks.workspaceHiddenOnly) return result("workspace_not_isolated");
  const memberships = rows(state,"saas.memberships").filter(x => sameTenant(x) && x.workspaceId === workspaceId && x.principalId === principalId && active(x));
  checks.membershipActive = memberships.length === 1;
  const subscriptions = rows(state,"saas.subscriptions").filter(x => product(x) && active(x));
  const entitlements = rows(state,"saas.entitlements").filter(x => product(x) && x.workspaceId === workspaceId && active(x) && x.capability === "workspace-access");
  const jobs = rows(state,"saas.provisioningJobs").filter(x => product(x) && x.workspaceId === workspaceId && x.status === "succeeded");
  const matches = entitlements.flatMap(e => subscriptions.filter(s => s.subscriptionId === e.subscriptionId && s.planId === e.sourcePlanId).flatMap(s =>
    jobs.filter(j => j.subscriptionId === s.subscriptionId && Array.isArray(j.entitlementIds) && j.entitlementIds.includes(e.entitlementId))));
  checks.commercialReady = matches.length === 1;
  const grants = rows(state,"saas.accessGrants").filter(x => product(x) && x.principalId === principalId);
  checks.existingGrantAbsent = grants.length === 0;
  if (!checks.membershipActive) return result("membership_not_verified");
  if (!checks.commercialReady) return result("commercial_context_not_ready");
  if (!checks.existingGrantAbsent) return result("existing_grant_requires_review");
  return result("qualified");
}
