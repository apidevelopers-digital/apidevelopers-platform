import test from "node:test";
import assert from "node:assert/strict";

import { createDelegatedSaasAccessApp } from "../src/saas-delegated-access-v2.mjs";

const SUBJECT_REF = "a".repeat(64);

function actor(scopes = []) {
  return Object.freeze({
    role: "service",
    principal: Object.freeze({
      id: "component.principal.backend-zuni",
      tenantId: "component.tenant.acme",
      scopes: Object.freeze([...scopes]),
    }),
  });
}

test("delegated SaaS v2 derives subject scopes from AccessGrant and exposes opaque binding context", async () => {
  const observed = {};
  const app = createDelegatedSaasAccessApp({
    authenticator: {
      authenticate: async () => actor(["saas:access:delegate"]),
    },
    federatedPrincipal: {
      resolveFederatedPrincipal: async (input) => {
        observed.federatedIdentity = input;
        return Object.freeze({
          principalId: "component.principal.0123456789abcdef0123456789abcdef",
          tenantId: input.tenantId,
          status: "active",
        });
      },
    },
    saasAccess: {
      resolveActiveGrant: async (input) =>
        Object.freeze({
          resolved: true,
          reason: null,
          grant: Object.freeze({
            accessGrantId: "component.access.acme.main.zuni.user",
            principalId: input.principalId,
            tenantId: input.tenantId,
            workspaceId: "component.workspace.acme.zuni-main",
            productId: input.productId,
            requiredScopes: Object.freeze(["zuni:read"]),
            grantedScopes: Object.freeze(["zuni:read", "zuni:reply"]),
            status: "active",
          }),
        }),
      evaluateAccess: async (input) => {
        observed.identity = input.identity;
        return Object.freeze({ allowed: true, reason: null, missingScopes: [] });
      },
    },
  });

  const response = await app.handleRequest({
    method: "GET",
    url: "/v1/saas/access/delegated?productId=zuni",
    headers: {
      "x-delegated-subject-ref": SUBJECT_REF,
      "x-delegated-scopes": "zuni:admin",
    },
  });

  assert.equal(response.status, 200);
  assert.equal(observed.federatedIdentity.provider, "unico");
  assert.equal(observed.federatedIdentity.subjectType, "unico_subject_ref");
  assert.equal(observed.federatedIdentity.externalSubject, SUBJECT_REF);
  assert.deepEqual(observed.identity.principal.scopes, ["zuni:read", "zuni:reply"]);
  assert.equal(observed.identity.principal.scopes.includes("zuni:admin"), false);

  const body = JSON.parse(response.body);
  assert.equal(body.allowed, true);
  assert.equal(body.principalId, "component.principal.0123456789abcdef0123456789abcdef");
  assert.deepEqual(body.binding, {
    tenantId: "component.tenant.acme",
    workspaceId: "component.workspace.acme.zuni-main",
    accessGrantId: "component.access.acme.main.zuni.user",
    productId: "zuni",
  });
  assert.equal(Object.hasOwn(body, "externalSubject"), false);
  assert.equal(Object.hasOwn(body, "subjectRef"), false);
});

test("delegated SaaS v2 remains fail-closed without service delegation scope", async () => {
  const app = createDelegatedSaasAccessApp({
    authenticator: {
      authenticate: async () => actor(["saas:access:read"]),
    },
    federatedPrincipal: {
      resolveFederatedPrincipal: async () => {
        throw new Error("must not resolve subject");
      },
    },
    saasAccess: {
      resolveActiveGrant: async () => {
        throw new Error("must not resolve grant");
      },
      evaluateAccess: async () => {
        throw new Error("must not evaluate");
      },
    },
  });

  const response = await app.handleRequest({
    method: "GET",
    url: "/v1/saas/access/delegated?productId=zuni",
    headers: { "x-delegated-subject-ref": SUBJECT_REF },
  });

  assert.equal(response.status, 403);
  assert.equal(JSON.parse(response.body).reason, "delegation_scope_forbidden");
});


test("Zuni identity diagnostic checks only the authenticated tenant and subject, never grants access or creates principals", async () => {
  const { createHash } = await import("node:crypto");
  const tenantId = "component.tenant.acme";
  const digest = createHash("sha256").update(tenantId + "\0" + "checkout-activation" + "\0" + SUBJECT_REF).digest("hex");
  const id = "component.principal." + digest.slice(0, 32);
  const observed = [];
  const app = createDelegatedSaasAccessApp({
    authenticator: { authenticate: async () => actor(["saas:access:delegate"]) },
    federatedPrincipal: {
      resolveFederatedPrincipal: async () => { throw new Error("diagnostic must not write"); },
      getFederatedPrincipal: async (key) => key === "component.federated-principal." + digest
        ? { tenantId, provider: "checkout-activation", externalSubjectHash: digest, principalId: id, status: "active" } : null,
    },
    saasAccess: {
      resolveActiveGrant: async (input) => {
        observed.push(input);
        return { resolved: true, grant: { tenantId, productId: "zuni", principalId: id, status: "active", grantedScopes: ["zuni:reply"] } };
      },
      evaluateAccess: async () => { throw new Error("diagnostic must not authorize"); },
    },
  });
  const response = await app.handleRequest({
    url: "/v1/saas/access/delegated?productId=zuni&diagnostic=identity",
    headers: { "x-delegated-subject-ref": SUBJECT_REF, "x-tenant-id": "other" },
  });
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.allowed, false);
  assert.equal(body.diagnosticOnly, true);
  assert.equal(body.writesExecuted, false);
  assert.equal(body.identities.unico.grantActive, false);
  assert.equal(body.identities["checkout-activation"].replyScopePresent, true);
  assert.deepEqual(observed, [{ tenantId, principalId: id, productId: "zuni" }]);
  assert.equal(JSON.stringify(body).includes(id), false);
  const other = await app.handleRequest({ url: "/v1/saas/access/delegated?productId=uni-juri&diagnostic=identity", headers: { "x-delegated-subject-ref": SUBJECT_REF } });
  assert.equal(other.status, 400);
});

test("Hidden preflight uses only authenticated tenant and existing unico principal, never authorizes", async () => {
  const {createHash} = await import("node:crypto");
  const tenantId = "component.tenant.acme";
  const digest = createHash("sha256").update(tenantId + "\0unico\0" + SUBJECT_REF).digest("hex");
  const principalId = "component.principal." + digest.slice(0,32);
  let observed;
  const app = createDelegatedSaasAccessApp({
    authenticator:{authenticate:async()=>actor(["saas:access:delegate"])},
    federatedPrincipal:{
      resolveFederatedPrincipal:async()=>{throw Error("no writes")},
      getFederatedPrincipal:async key=>key==="component.federated-principal."+digest
        ? {tenantId,principalId,provider:"unico",externalSubjectHash:digest,status:"active"} : null,
    },
    saasAccess:{resolveActiveGrant:async()=>({resolved:false,reason:"access_grant_not_found"}),evaluateAccess:async()=>{throw Error("no authorization")}},
    qualifyHiddenGrantContext:async input=>{observed=input;return {ready:false,reason:"membership_not_verified",writesExecuted:false};},
  });
  const result = await app.handleRequest({url:"/v1/saas/access/delegated?productId=zuni&diagnostic=identity",headers:{"x-delegated-subject-ref":SUBJECT_REF,"x-tenant-id":"other"}});
  const body=JSON.parse(result.body);
  assert.deepEqual(observed,{tenantId,principalId});
  assert.equal(body.allowed,false);
  assert.equal(body.hiddenGrantPreflight.reason,"membership_not_verified");
  assert.equal(JSON.stringify(body).includes(principalId),false);
});
