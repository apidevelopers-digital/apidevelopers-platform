import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoRuntime } from './runtime.mjs';

const issuer = 'https://id.example.test/realms/demo';
const resource = 'https://mcp.example.test/mcp';
const clientId = 'unidesk-mcp';
const sdk = {
  Server: class {
    handlers = {};
    setRequestHandler(k, h) { this.handlers[k] = h; }
    async connect(t) { t.handlers = this.handlers; }
    async close() {}
  },
  StreamableHTTPServerTransport: class {
    async handleRequest(req, res, body) { return this.handlers[body.method](body); }
  },
  ListToolsRequestSchema: 'list',
  CallToolRequestSchema: 'call'
};
const jose = {
  createRemoteJWKSet() { return {}; },
  async jwtVerify(token) {
    if (!['alice', 'bob', 'unknown'].includes(token)) throw new Error('invalid');
    return { payload: { sub: token, typ: 'Bearer', azp: clientId, scope: 'unidesk:demo' } };
  }
};
const config = { issuer, resource, clientId, sdk, jose,
  resolveTenant: async ({ subject }) => subject === 'unknown' ? null : 'demo' };
function response() {
  return { once() {}, writeHead(code) { this.code = code; }, end() {} };
}
const read = r => JSON.parse(r.content[0].text);
test('composed runtime fails closed without membership resolver', () => {
  assert.throws(() => createDemoRuntime({ ...config, resolveTenant: undefined }), /MEMBERSHIP_REQUIRED/);
});
test('composed runtime denies invalid and unregistered identities', async () => {
  const runtime = createDemoRuntime(config);
  for (const token of ['invalid', 'unknown']) {
    const res = response();
    await runtime.handle({ headers: { authorization: 'Bearer ' + token } }, res, { method: 'list' });
    assert.equal(res.code, 401);
  }
});
test('composed runtime preserves mission ownership across requests', async () => {
  const runtime = createDemoRuntime(config);
  const call = (token, name, args) => runtime.handle(
    { headers: { authorization: 'Bearer ' + token } }, response(),
    { method: 'call', params: { name, arguments: args } });
  const mission = read(await call('alice', 'mission_create', { objective: 'email.review' }));
  assert.equal(mission.realExecution, false);
  assert.equal(read(await call('alice', 'mission_status', { missionId: mission.id })).id, mission.id);
  assert.equal((await call('bob', 'mission_status', { missionId: mission.id })).isError, true);
  assert.equal((await call('alice', 'email_send', {})).isError, true);
});
