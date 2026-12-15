import assert from "node:assert/strict";
import test from "node:test";

import {
  createOperationalHttpServer,
} from "../src/operational-http-transport.mjs";

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address();
}

async function close(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
test("transport passes bounded JSON body to the operational app", async (t) => {
  const calls = [];
  const server = createOperationalHttpServer({
    app: {
      async handleRequest(request) {
        calls.push(request);
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ok: true }),
        };
      },
    },
  });

  const address = await listen(server);
  t.after(() => close(server));
  const response = await fetch(
    `http://127.0.0.1:${address.port}/v1/operator/status`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ correlationId: "corr_1" }),
    },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "/v1/operator/status");
  assert.deepEqual(JSON.parse(calls[0].body), { correlationId: "corr_1" });
});
test("transport rejects oversized body before calling the app", async (t) => {
  let calls = 0;
  const server = createOperationalHttpServer({
    maxBodyBytes: 1024,
    app: {
      async handleRequest() {
        calls += 1;
        return { status: 200, headers: {}, body: "{}" };
      },
    },
  });

  const address = await listen(server);
  t.after(() => close(server));
  const response = await fetch(
    `http://127.0.0.1:${address.port}/v1/operator/status`,
    {
      method: "POST",
      body: "x".repeat(2048),
    },
  );
  const payload = await response.json();

  assert.equal(response.status, 413);
  assert.equal(payload.error, "request_too_large");
  assert.equal(payload.productionChanged, false);
  assert.equal(payload.contentReturned, false);
  assert.equal(calls, 0);
});
test("transport returns a sanitized internal error", async (t) => {
  const logs = [];
  const server = createOperationalHttpServer({
    logger: {
      error(message) {
        logs.push(JSON.parse(message));
      },
    },
    app: {
      async handleRequest() {
        throw new Error("sensitive internal detail");
      },
    },
  });

  const address = await listen(server);
  t.after(() => close(server));
  const response = await fetch(`http://127.0.0.1:${address.port}/failure`, {
    method: "POST",
    body: "{}",
  });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.deepEqual(payload, {
    error: "internal_error",
    productionChanged: false,
    contentReturned: false,
    rowsReturned: false,
    valuesReturned: false,
  });
  assert.equal(JSON.stringify(payload).includes("sensitive"), false);
  assert.deepEqual(logs, [
    {
      method: "POST",
      path: "/failure",
      error: {
        name: "Error",
        message: "sensitive internal detail",
      },
    },
  ]);
});

test("transport reads pre-materialized request bodies from managed adapters", async () => {
  const calls = [];
  const response = {
    status: null,
    headers: null,
    body: "",
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body = "") {
      this.body = body;
    },
  };
  const server = createOperationalHttpServer({
    app: {
      async handleRequest(request) {
        calls.push(request);
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ok: true }),
        };
      },
    },
  });
  const listener = server.listeners("request")[0];

  await listener({
    method: "POST",
    url: "/v1/web-agent/conversations",
    headers: { "content-type": "application/json" },
    body: { message: "olá" },
  }, response);

  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "/v1/web-agent/conversations");
  assert.deepEqual(JSON.parse(calls[0].body), { message: "olá" });
});

test("managed adapter with broken async iterator still reads bounded body and preserves Hidden auth denial", async () => {
  const { EventEmitter } = await import("node:events");
  const { createHiddenInstitutionalAccessApp, HIDDEN_INSTITUTIONAL_ACCESS_PATH } = await import("../src/zuni-institutional-hidden-access-http.mjs");
  let authCalls=0, storeReads=0;
  const app=createHiddenInstitutionalAccessApp({
    authenticator:{async authenticate(){authCalls++;return null;}},
    store:{async read(){storeReads++;throw Error("must not read");}},
    enabled:false,
  });
  const server=createOperationalHttpServer({app,maxBodyBytes:1024});
  const listener=server.listeners("request")[0];
  async function invoke(chunks){
    const req=Object.assign(new EventEmitter(),{
      method:"POST",url:HIDDEN_INSTITUTIONAL_ACCESS_PATH,headers:{"content-type":"application/json"},
      [Symbol.asyncIterator](){throw new TypeError("request is not async iterable");},
    });
    const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};
    const pending=listener(req,res);
    for(const chunk of chunks)req.emit("data",Buffer.from(chunk));
    req.emit("end");
    await pending;
    return res;
  }
  const denied=await invoke(["{","}"]);
  assert.equal(denied.status,401);assert.equal(JSON.parse(denied.body).reason,"unauthorized");
  assert.equal(authCalls,1);assert.equal(storeReads,0);
  const oversized=await invoke(["x".repeat(1025)]);
  assert.equal(oversized.status,413);assert.equal(authCalls,1);assert.equal(storeReads,0);
});
