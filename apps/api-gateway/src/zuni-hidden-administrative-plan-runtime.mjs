import { createHiddenAdministrativeEnrollment } from "./zuni-hidden-administrative-enrollment.mjs";
import { createHiddenEnrollmentEvidenceVerifier } from "./zuni-hidden-enrollment-evidence-verifier.mjs";

const deny = reason => Object.freeze({ok:false,reason,writesExecuted:false,chargeExecuted:false,messagesSent:false,secretsExposed:false});

// Internal, read-only composition. Only the trusted server composition supplies
// the session resolver and existing Meta verifier. Neither is request data.
// The session resolver must return a current session from an authenticated
// operator flow, never a freshly minted token or a value read from a log.
// No route, new credential, configuration change or writer is attached here.
export function createHiddenAdministrativePlanRuntime({
  gateway, configuredTenantId, expectedOperatorEmail,
  getAuthenticatedOperatorSession, verifyExistingProvider,
  fetchImpl = globalThis.fetch, now = Date.now,
} = {}) {
  if (typeof gateway?.authenticator?.authenticate !== "function" ||
      typeof gateway?.store?.read !== "function" ||
      typeof getAuthenticatedOperatorSession !== "function" ||
      (verifyExistingProvider !== undefined && typeof verifyExistingProvider !== "function") ||
      typeof now !== "function") throw new TypeError("Trusted Hidden runtime dependencies required");
  const verify = createHiddenEnrollmentEvidenceVerifier({
    expectedOperatorEmail, ...(verifyExistingProvider ? {verifyProvider: () => verifyExistingProvider()} : {}), fetchImpl, now,
  });
  const service = createHiddenAdministrativeEnrollment({
    authenticator: gateway.authenticator,
    store: Object.freeze({read: () => gateway.store.read()}),
    configuredTenantId, clock: () => new Date(now()).toISOString(),
    verifyEvidence: async () => {
      const sessionToken = await getAuthenticatedOperatorSession();
      return verify({sessionToken});
    },
    writeEnabled: false,
  });
  return Object.freeze({
    async plan(input = {}) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).some(key => key !== "headers"))
        return deny("unexpected_plan_input");
      return service.plan({headers: input.headers});
    },
  });
}
