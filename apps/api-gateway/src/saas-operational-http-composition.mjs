import { createSaasAccessComposition } from "./saas-access-composition.mjs";
import { createDelegatedSaasAccessApp } from "./saas-delegated-access-v2.mjs";
import { createHiddenInstitutionalAccessApp, HIDDEN_INSTITUTIONAL_ACCESS_PATH } from "./zuni-institutional-hidden-access-http.mjs";
import { qualifyHiddenGrant } from "./zuni-hidden-grant-preflight.mjs";
import { createSaasProvisioningApp } from "./saas-provisioning.mjs";
import { createZuniPreviewProvisioningApp } from "./saas-zuni-preview-provisioning.mjs";
import { createZuniCommercialActivationPlanApp } from "./saas-zuni-commercial-activation-plan.mjs";
import { createZuniCommercialActivationDryRunApp } from "./saas-zuni-commercial-activation-dry-run.mjs";
import { createZuniCommercialActivationControlledWriteApp } from "./saas-zuni-commercial-activation-controlled-write.mjs";
import { createUniCoProvisioningApp } from "./saas-uni-co-provisioning.mjs";
import { createUniCoCustomerProvisioningApp } from "./saas-uni-co-customer-provisioning.mjs";
import { createZuniProvisioningRuntimeGuard } from "./saas-zuni-provisioning-runtime-guard.mjs";
import { createZuniOperationalReadinessComposition } from "./saas-zuni-operational-readiness-composition.mjs";
import { createZuniPublicReadinessProbe } from "./saas-zuni-public-readiness-probe.mjs";
import { createUniJuriAccessInventoryApp } from "./saas-unijuri-access-inventory.mjs";
import {
  createUniJuriAccessHttpApp,
  resolveUniJuriAccessWriteEnabled,
} from "./saas-unijuri-access-http.mjs";
import {
  createUniJuriBootstrapHttpApp,
  resolveUniJuriBootstrapWriteEnabled,
} from "./saas-unijuri-bootstrap-http.mjs";
import { createApp } from "./server.mjs";

function pathnameOf(url) {
  return new URL(String(url ?? "/"), "http://api-gateway.local").pathname;
}

function resolveZuniReadinessProbe({ probeZuniProductReadiness, zuniReadinessFetch } = {}) {
  if (typeof probeZuniProductReadiness === "function") return probeZuniProductReadiness;
  const fetchFn = zuniReadinessFetch ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return undefined;
  return createZuniPublicReadinessProbe({ fetchFn });
}

export function createSaasOperationalHttpComposition({
  app, authenticator, audit, store, clock, delegatedBindingSigner,
  zuniProductProvisioner, probeZuniProductReadiness, zuniReadinessFetch,
  unijuriBootstrapWriteEnabled = resolveUniJuriBootstrapWriteEnabled(),
  unijuriAccessWriteEnabled = resolveUniJuriAccessWriteEnabled(),
} = {}) {
  if (typeof app?.handleRequest !== "function") throw new TypeError("app.handleRequest must be a function");
  if (typeof authenticator?.authenticate !== "function") throw new TypeError("authenticator.authenticate must be a function");
  if (!store || typeof store.read !== "function") throw new TypeError("store is required");

  const saasComposition = createSaasAccessComposition({ store, ...(clock ? { clock } : {}) });
  const saasApp = createApp({ authenticator, audit, saasAccess: saasComposition.saasAccess });
  const delegatedApp = createDelegatedSaasAccessApp({
    authenticator,
    saasAccess: saasComposition.saasAccess,
    federatedPrincipal: saasComposition.federatedPrincipal,
    qualifyHiddenGrantContext: async ({tenantId, principalId}) => qualifyHiddenGrant({state: await store.read(), tenantId, principalId}),
    ...(delegatedBindingSigner ? { bindingSigner: delegatedBindingSigner } : {}),
  });
  const hiddenInstitutionalAccessApp=createHiddenInstitutionalAccessApp({authenticator,store,enabled:process.env.ZUNI_INSTITUTIONAL_HIDDEN_ACCESS_ENABLED==="true",institutionalTenantId:process.env.API_GATEWAY_OPERATOR_TENANT_ID});
  const unijuriAccessInventoryApp = createUniJuriAccessInventoryApp({ authenticator, store });
  const unijuriAccessRuntime = Object.freeze({
    getTenant: (...args) => saasComposition.saasRuntime.getTenant(...args),
    getWorkspace: (...args) => saasComposition.saasRuntime.getWorkspace(...args),
    getSubscription: (...args) => saasComposition.saasRuntime.getSubscription(...args),
    getEntitlement: (...args) => saasComposition.saasRuntime.getEntitlement(...args),
    getProvisioningJob: (...args) => saasComposition.saasRuntime.getProvisioningJob(...args),
    grantAccess: (...args) => saasComposition.saasAccess.grantAccess(...args),
    activateAccess: (...args) => saasComposition.saasAccess.activateAccess(...args),
  });
  const unijuriAccessApp = createUniJuriAccessHttpApp({
    authenticator,
    runtime: unijuriAccessRuntime,
    audit: typeof audit === "function" ? audit : async () => {},
    writeEnabled: unijuriAccessWriteEnabled === true,
  });
  const unijuriBootstrapApp = createUniJuriBootstrapHttpApp({
    authenticator,
    saasRuntime: saasComposition.saasRuntime,
    federatedPrincipal: saasComposition.federatedPrincipal,
    audit: typeof audit === "function" ? audit : async () => {},
    writeEnabled: unijuriBootstrapWriteEnabled === true,
    ...(clock ? { clock } : {}),
  });
  const zuniCommercialActivationPlanApp = createZuniCommercialActivationPlanApp({ authenticator });
  const zuniCommercialActivationDryRunApp = createZuniCommercialActivationDryRunApp({ authenticator });
  const zuniCommercialActivationControlledWriteApp =
    createZuniCommercialActivationControlledWriteApp({
      authenticator,
      runtime: saasComposition.saasRuntime,
      audit: typeof audit === "function" ? audit : async () => {},
      writeEnabled: false,
    });
  const uniCoProvisioningApp = createUniCoProvisioningApp({
    authenticator,
    saasRuntime: saasComposition.saasRuntime,
    saasAccess: saasComposition.saasAccess,
    federatedPrincipal: saasComposition.federatedPrincipal,
    ...(clock ? { clock } : {}),
  });
  const uniCoCustomerProvisioningApp = createUniCoCustomerProvisioningApp({
    provisioningApp: uniCoProvisioningApp,
    saasRuntime: saasComposition.saasRuntime,
    saasAccess: saasComposition.saasAccess,
    membershipRuntime: saasComposition.membershipRuntime,
    ...(clock ? { clock } : {}),
  });
  const concreteProbe = resolveZuniReadinessProbe({ probeZuniProductReadiness, zuniReadinessFetch });
  const readinessProvisioner =
    zuniProductProvisioner ??
    (typeof concreteProbe === "function"
      ? createZuniOperationalReadinessComposition({
          saasRuntime: saasComposition.saasRuntime,
          probeZuniProductReadiness: concreteProbe,
        }).adapter
      : undefined);
  const guardedProvisioningRuntime = createZuniProvisioningRuntimeGuard({
    saasRuntime: saasComposition.saasRuntime,
    ...(readinessProvisioner ? { zuniProductProvisioner: readinessProvisioner } : {}),
  });
  const provisioningApp = createSaasProvisioningApp({
    authenticator: authenticator,
    saasRuntime: guardedProvisioningRuntime,
    saasAccess: saasComposition.saasAccess,
    federatedPrincipal: saasComposition.federatedPrincipal,
    ...(clock ? { clock } : {}),
  });
  let zuniPreviewProvisioningApp = null;
  const getZuniPreviewProvisioningApp = () => {
    if (zuniPreviewProvisioningApp) return zuniPreviewProvisioningApp;
    zuniPreviewProvisioningApp = createZuniPreviewProvisioningApp({
      authenticator: authenticator,
      saasRuntime: guardedProvisioningRuntime,
      saasAccess: saasComposition.saasAccess,
      federatedPrincipal: saasComposition.federatedPrincipal,
      ...(clock ? { clock } : {}),
    });
    return zuniPreviewProvisioningApp;
  };

  const wrappedApp = Object.freeze({
    async handleRequest(request = {}) {
      const pathname = pathnameOf(request.url);
      if (pathname === HIDDEN_INSTITUTIONAL_ACCESS_PATH) return hiddenInstitutionalAccessApp.handleRequest(request);
      if (pathname === "/v1/saas/uni-juri/bootstrap") {
        return unijuriBootstrapApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/uni-juri/access/provision") {
        return unijuriAccessApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/uni-juri/access/inventory") {
        return unijuriAccessInventoryApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/uni-co/provision") {
        return uniCoCustomerProvisioningApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/zuni/activation/plan") {
        return zuniCommercialActivationPlanApp.handleRequest);
      }
      if (pathname === "/v1/saas/zuni/activation/dry-run") {
        return zuniCommercialActivationDryRunApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/zuni/activation/write") {
        return zuniCommercialActivationControlledWriteApp.handleRequest(request);
      }
      if (pathname === "/v1/saas/zuni-preview/provision") {
        return getZuniPreviewProvisioningApp().handleRequest(request);
      }
      if (pathname === "/v1/saas/provision") return provisioningApp.handleRequest(request);
      if (pathname === "/v1/saas/access/delegated") return delegatedApp.handleRequest(request);
      if (pathname === "/v1/saas/access") return saasApp.handleRequest(request);
      return app.handleRequest(request);
    },
  });
  return Object.freeze({
    app: wrappedApp,
    saasRuntime: saasComposition.saasRuntime,
    saasAccess: saasComposition.saasAccess,
    federatedPrincipal: saasComposition.federatedPrincipal,
  });
}
