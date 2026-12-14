import { createHash } from "node:crypto";
import { authorize } from "@apidevelopers/auth-core";

const DELEGATE_SCOPE = "saas:access:delegate";
const SUBJECT_REF_PATTERN = /^[a-f0-9]{64}$/;

function jsonResponse(status, payload) {
  return Object.freeze({
    status,
    headers: Object.freeze({
      "content-type": "application/json; charset=utf-8",
    }),
    body: JSON.stringify(payload),
  });
}

function normalizeHeader(headers, name) {
  const value = headers?.[name] ?? headers?.[name.toLowerCase()];
  return String(value ?? "").trim();
}

export function createDelegatedSaasAccessApp({
  authenticator,
  saasAccess,
  federatedPrincipal,
  bindingSigner,
  qualifyHiddenGrantContext,
  provider = "unico",
} = {}) {
  if (typeof authenticator?.authenticate !== "function") {
    throw new TypeError("authenticator.authenticate must be a function");
  }
  if (
    typeof saasAccess?.evaluateAccess !== "function" ||
    typeof saasAccess?.resolveActiveGrant !== "function"
  ) {
    throw new TypeError("saasAccess.evaluateAccess and resolveActiveGrant must be functions");
  }
  if (typeof federatedPrincipal?.resolveFederatedPrincipal !== "function") {
    throw new TypeError("federatedPrincipal.resolveFederatedPrincipal must be a function");
  }
  if (bindingSigner !== undefined && typeof bindingSigner?.signBinding !== "function") {
    throw new TypeError("bindingSigner.signBinding must be a function");
  }

  return Object.freeze({
    async handleRequest({ method = "GET", url = "/", headers = {} } = {}) {
      const normalizedMethod = String(method).toUpperCase();
      const requestUrl = new URL(String(url), "http://api-gateway.local");

      if (
        normalizedMethod !== "GET" ||
        requestUrl.pathname !== "/v1/saas/access/delegated"
      ) {
        return null;
      }

      const actor = await authenticator.authenticate(headers);
      if (!actor) {
        return jsonResponse(401, { allowed: false, reason: "unauthorized" });
      }

      const delegation = authorize(actor, { scopes: [DELEGATE_SCOPE] });
      if (!delegation.allowed) {
        return jsonResponse(403, {
          allowed: false,
          reason: "delegation_scope_forbidden",
          missingScopes: delegation.missingScopes,
        });
      }

      const tenantId = actor?.principal?.tenantId;
      if (!tenantId) {
        return jsonResponse(403, {
          allowed: false,
          reason: "tenant_context_unavailable",
        });
      }

      const subjectRef = normalizeHeader(headers, "x-delegated-subject-ref").toLowerCase();
      if (!SUBJECT_REF_PATTERN.test(subjectRef)) {
        return jsonResponse(400, {
          allowed: false,
          reason: "delegated_subject_ref_required",
        });
      }

      const productId = requestUrl.searchParams.get("productId")?.trim();
      if (!productId) {
        return jsonResponse(400, {
          allowed: false,
          reason: "product_context_required",
        });
      }

      // Explicit, Zuni-only diagnostic: no creation of principals, no authorization fallback.
      if (requestUrl.searchParams.get("diagnostic") === "identity") {
        if (productId !== "zuni") return jsonResponse(400, { allowed: false, reason: "diagnostic_product_unsupported" });
        if (typeof federatedPrincipal.getFederatedPrincipal !== "function") {
          return jsonResponse(503, { allowed: false, reason: "diagnostic_unavailable" });
        }
        const identities = {};
        for (const candidate of ["unico", "checkout-activation"]) {
          const digest = createHash("sha256").update(`${tenantId}\0${candidate}\0${subjectRef}`, "utf8").digest("hex");
          const existing = await federatedPrincipal.getFederatedPrincipal(`component.federated-principal.${digest}`);
          const expectedId = `component.principal.${digest.slice(0, 32)}`;
          const principalMatches = existing?.tenantId === tenantId && existing?.provider === candidate &&
            existing?.externalSubjectHash === digest && existing?.principalId === expectedId &&
            existing?.status === "active";
          const resolution = principalMatches
            ? await saasAccess.resolveActiveGrant({ tenantId, principalId: expectedId, productId })
            : null;
          const grant = resolution?.grant;
          const active = resolution?.resolved === true && grant?.status === "active" &&
            grant?.tenantId === tenantId && grant?.principalId === expectedId && grant?.productId === "zuni";
          identities[candidate] = {
            principalActive: Boolean(principalMatches),
            grantActive: Boolean(active),
            grantAmbiguous: resolution?.reason === "access_grant_ambiguous",
            replyScopePresent: Boolean(active && Array.isArray(grant.grantedScopes) && grant.grantedScopes.includes("zuni:reply")),
          };
        }
        // The optional preflight sees only the already authenticated tenant and derived subject.
        let hiddenGrantPreflight;
        if (identities.unico.principalActive && typeof qualifyHiddenGrantContext === "function") {
          try {
            const digest = createHash("sha256").update(`${tenantId}\0unico\0${subjectRef}`, "utf8").digest("hex");
            hiddenGrantPreflight = await qualifyHiddenGrantContext({
              tenantId, principalId: `component.principal.${digest.slice(0, 32)}`,
            });
          } catch { hiddenGrantPreflight = {ready:false, reason:"preflight_unavailable", writesExecuted:false}; }
        }
        return jsonResponse(200, {
          allowed: false, diagnosticOnly: true, identities, writesExecuted: false,
          ...(hiddenGrantPreflight ? {hiddenGrantPreflight} : {}),
        });
      }

      const principal = await federatedPrincipal.resolveFederatedPrincipal({
        tenantId,
        provider,
        externalSubject: subjectRef,
        subjectType: "unico_subject_ref",
      });

      const binding = await saasAccess.resolveActiveGrant({
        tenantId,
        principalId: principal.principalId,
        productId,
      });
      if (!binding.resolved) {
        return jsonResponse(403, {
          allowed: false,
          reason: binding.reason,
          principalId: principal.principalId,
        });
      }

      const grant = binding.grant;
      const subjectIdentity = Object.freeze({
        role: "delegated-subject",
        principal: Object.freeze({
          id: principal.principalId,
          tenantId,
          status: principal.status,
          scopes: Object.freeze([...(grant.grantedScopes ?? grant.requiredScopes ?? [])]),
        }),
      });

      const decision = await saasAccess.evaluateAccess({
        identity: subjectIdentity,
        accessGrantId: grant.accessGrantId,
        tenantId,
        workspaceId: grant.workspaceId,
        productId: grant.productId,
      });

      const publicBinding = Object.freeze({
        tenantId,
        workspaceId: grant.workspaceId,
        accessGrantId: grant.accessGrantId,
        productId: grant.productId,
      });

      const bindingProof =
        decision.allowed && bindingSigner
          ? await bindingSigner.signBinding({
              ...publicBinding,
              principalId: principal.principalId,
            })
          : null;

      let commercial = null;
      if (decision.allowed && typeof saasAccess.resolveCommercialContext === "function") {
        const commercialContext = await saasAccess.resolveCommercialContext({
          accessGrantId: grant.accessGrantId,
          tenantId,
          workspaceId: grant.workspaceId,
          productId: grant.productId,
        });
        if (!commercialContext.resolved) {
          return jsonResponse(403, {
            allowed: false,
            reason: commercialContext.reason,
            principalId: principal.principalId,
            binding: publicBinding,
          });
        }
        commercial = commercialContext.commercial;
      }

      return jsonResponse(decision.allowed ? 200 : 403, {
        ...decision,
        principalId: principal.principalId,
        binding: publicBinding,
        ...(bindingProof ? { bindingProof } : {}),
        ...(commercial ? { commercial } : {}),
      });
    },
  });
}
