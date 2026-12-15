import assert from "node:assert/strict";
import test from "node:test";

import {
  attachTrustFaceAccessDurablePreviewToGateway,
  createTrustFaceAccessDurableRuntimeTransform,
} from "../src/trust-face-access-durable-runtime-transform.mjs";

function createGateway() {
  return Object.freeze({
    app: Object.freeze({
      handleRequest() {
        return { status: 200, headers: {}, body: "{\"ok\":true}" };
      },
    }),
    readiness: { check() { return { status: "ready" }; } },
    store: {},
  });
}

async function readStatus(gateway) {
  const response = await gateway.app.handleRequest({
    method: "GET",
    url: "https://gateway.apidevelopers.digital/v1/trust/face-access/status",
  });
  assert.equal(response.status, 200);
  return JSON.parse(response.body);
}

test("Trust Face Access durable runtime transform reports diagnostics when durable mode is disabled", async () => {
  const gateway = createGateway();
  const transformed = attachTrustFaceAccessDurablePreviewToGateway({
    gateway,
    env: {},
    cwd: "/runtime",
    config: { stateFilePath: "/runtime/state.json" },
  });

  assert.notEqual(transformed, gateway);
  const status = await readStatus(transformed);

  assert.equal(status.status, "preview");
  assert.equal(status.diagnostics.transformAttached, true);
  assert.equal(status.diagnostics.durableRuntimeEnabled, false);
  assert.equal(status.diagnostics.envFlagEnabled, false);
  assert.equal(status.diagnostics.cwd, "/runtime");
  assert.equal(status.diagnostics.fileFlagPath, "/public_html/.trust-face-access-durable-preview");
});

test("Trust Face Access durable runtime transform attaches durable service when enabled", async () => {
  const gateway = createGateway();
  const createdStores = [];
  const createdServices = [];

  const runtime = createTrustFaceAccessDurableRuntimeTransform({
    env: {
      TRUST_FACE_ACCESS_DURABLE_PREVIEW: "1",
      TRUST_FACE_ACCESS_DURABLE_STORE_FILE: ".var/trust-face.json",
      TRUST_FACE_ACCESS_RP_ID: "apidevelopers.digital",
      TRUST_FACE_ACCESS_ORIGIN: "https://trust.apidevelopers.digital",
    },
    cwd: "/runtime",
    config: { stateFilePath: "/should-not-be-used/state.json" },
    createStore(options) {
      createdStores.push(options);
      return { type: "file-store", path: options.path };
    },
    createService(options) {
      createdServices.push(options);
      return Object.freeze({
        status() {
          return {
            service: "trust-face-access",
            status: "durable_preview",
          };
        },
      });
    },
  });

  assert.equal(runtime.storePath, "/runtime/.var/trust-face.json");

  const transformed = attachTrustFaceAccessDurablePreviewToGateway({
    gateway,
    runtime,
  });

  assert.notEqual(transformed, gateway);
  assert.equal(transformed.trustFaceAccessDurablePreview.status.service, "trust-face-access");
  assert.equal(transformed.trustFaceAccessDurablePreview.status.status, "durable_preview");
  assert.equal(transformed.trustFaceAccess.status().status, "durable_preview");
  assert.equal(createdStores.length, 1);
  assert.equal(createdStores[0].path, "/runtime/.var/trust-face.json");
  assert.equal(createdServices.length, 1);
  assert.equal(createdServices[0].store.type, "file-store");

  const status = await readStatus(transformed);
  assert.equal(status.status, "durable_preview");
  assert.equal(status.diagnostics.transformAttached, true);
  assert.equal(status.diagnostics.durableRuntimeEnabled, true);
  assert.ok(status.diagnostics.storePath.endsWith("/public_html/.trust-face-access-durable-store.json"));
});

test("Trust Face Access durable runtime uses gateway state file as default path", () => {
  const runtime = createTrustFaceAccessDurableRuntimeTransform({
    env: { TRUST_FACE_ACCESS_DURABLE_PREVIEW: "true" },
    cwd: "/runtime",
    config: { stateFilePath: "/runtime/state.json" },
    createStore(options) {
      return { path: options.path };
    },
    createService(options) {
      return { store: options.store, status() { return { status: "durable_preview" }; } };
    },
  });

  assert.equal(runtime.storePath, "/runtime/state.json.trust-face-access.json");
});

test("Trust Face Access durable runtime resolves domain root from Hostinger hbuilds cwd", async () => {
  const runtime = createTrustFaceAccessDurableRuntimeTransform({
    env: { TRUST_FACE_ACCESS_DURABLE_PREVIEW: "1" },
    cwd: "/home/u242521810/domains/gateway.apidevelopers.digital/hbuilds/current/nodejs",
    createStore(options) {
      return { path: options.path };
    },
    createService(options) {
      return { store: options.store, status() { return { status: "durable_preview" }; } };
    },
  });

  assert.equal(
    runtime.storePath,
    "/home/u242521810/domains/gateway.apidevelopers.digital/public_html/.trust-face-access-durable-store.json",
  );

  const transformed = attachTrustFaceAccessDurablePreviewToGateway({
    gateway: createGateway(),
    runtime,
    env: { TRUST_FACE_ACCESS_DURABLE_PREVIEW: "1" },
    cwd: "/home/u242521810/domains/gateway.apidevelopers.digital/hbuilds/current/nodejs",
  });

  const status = await readStatus(transformed);
  assert.equal(
    status.diagnostics.fileFlagPath,
    "/home/u242521810/domains/gateway.apidevelopers.digital/public_html/.trust-face-access-durable-preview",
  );
});

test("enabled Trust Face wrapper preserves real Hidden authorization boundary on materialized POST", async () => {
  const {createHiddenInstitutionalAccessApp,HIDDEN_INSTITUTIONAL_ACCESS_PATH}=await import("../src/zuni-institutional-hidden-access-http.mjs");
  let authCalls=0;
  const app=createHiddenInstitutionalAccessApp({authenticator:{async authenticate(){authCalls++;return null;}},store:{async read(){throw Error("unexpected store read");}},enabled:false});
  const runtime={enabled:true,trustFaceAccess:{status(){return {status:"durable_preview"};}}};
  const wrap=gateway=>attachTrustFaceAccessDurablePreviewToGateway({gateway,runtime,env:{},cwd:"/runtime"});
  const gateway=wrap(wrap({app}));
  const res=await gateway.app.handleRequest({method:"POST",url:HIDDEN_INSTITUTIONAL_ACCESS_PATH,headers:{},body:"{}"});
  assert.equal(res.status,401);
  assert.equal(JSON.parse(res.body).reason,"unauthorized");
  assert.equal(authCalls,1);
});

test("enabled Trust Face wrapper passes unrelated POSTs through untouched even if JSON is invalid", async () => {
  const calls=[];
  const gateway=attachTrustFaceAccessDurablePreviewToGateway({
    gateway:{app:{handleRequest(request){calls.push(request);return {status:202,body:"{}"};}}},
    runtime:{enabled:true,trustFaceAccess:{}},env:{},cwd:"/runtime",
  });
  for(const url of ["/v1/saas/provision","/v1/trust/face-access/unknown","/v1/plugins/juri/call"]){
    const req={method:"POST",url,body:"not json"};
    assert.equal((await gateway.app.handleRequest(req)).status,202);
    assert.equal(calls.at(-1),req);
  }
});

test("enabled Trust Face consumes materialized JSON only on its four exact POST routes", async () => {
  const calls=[];
  const methods=["createRegistrationOptions","verifyRegistrationPreview","createAuthenticationOptions","verifyAuthenticationPreview"];
  const trustFaceAccess=Object.fromEntries(methods.map(method=>[method,async body=>{calls.push({method,body});return {ok:true};}]));
  const gateway=attachTrustFaceAccessDurablePreviewToGateway({gateway:{app:{handleRequest(){throw Error("unexpected delegation");}}},runtime:{enabled:true,trustFaceAccess},env:{},cwd:"/runtime"});
  const paths=["register/options","register/verify","authenticate/options","authenticate/verify"];
  for(let i=0;i<paths.length;i++){
    const res=await gateway.app.handleRequest({method:"POST",url:"/v1/trust/face-access/"+paths[i],body:JSON.stringify({test:i})});
    assert.equal(res.status,200);
    assert.deepEqual(calls.at(-1),{method:methods[i],body:{test:i}});
  }
  const bad=await gateway.app.handleRequest({method:"POST",url:"/v1/trust/face-access/register/options",body:"not json"});
  assert.equal(bad.status,400);
  assert.equal(calls.length,4);
});
