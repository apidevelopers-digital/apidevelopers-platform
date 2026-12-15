import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { createHttpServer, startDemo } from './server.mjs';

test('startup is opt-in and requires explicit membership', async () => {
  await assert.rejects(startDemo({}), /DEMO_DISABLED/);
  await assert.rejects(startDemo({ UNIDESK_DEMO_ENABLED: 'true' }), /MEMBERSHIP_REQUIRED/);
});

test('HTTP routes and discovery with simulated runtime', async () => {
  const metadata = { resource: 'https://example.test/mcp', authorization_servers: ['https://id.example.test'] };
  let calls = 0;
  const server = createHttpServer({ metadata, handle(req, res, body) {
    calls++;
    assert.equal(body.method, 'tools/list');
    res.writeHead(401, { 'WWW-Authenticate': 'Bearer' });
    res.end();
  }});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { host: 'example.test' };
  try {
    const send = (path, method, extra, body) => new Promise((resolve, reject) => {
      const req = request(url + path, { method, headers: { ...headers, ...extra } }, res => {
        let data = ''; res.setEncoding('utf8'); res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(data) }));
      });
      req.on('error', reject); req.end(body);
    });
    const get = (path, extra = {}) => send(path, 'GET', extra);
    assert.deepEqual(await (await get('/.well-known/oauth-protected-resource/mcp')).json(), metadata);
    assert.equal((await get('/healthz')).status, 200);
    assert.equal((await get('/healthz', { origin: 'https://other.test' })).status, 403);
    assert.equal((await get('/healthz', { host: 'other.test' })).status, 403);
    assert.equal((await get('/mcp')).status, 405);
    assert.equal((await get('/unknown')).status, 404);
    const post = body => send('/mcp', 'POST', { 'content-type': 'application/json' }, body);
    assert.equal((await post('{')).status, 400);
    assert.equal((await post(JSON.stringify({ method: 'tools/list' }))).status, 401);
    assert.equal(calls, 1);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
