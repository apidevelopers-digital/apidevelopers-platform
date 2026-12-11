import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export function createHttpServer(runtime, { port = 8787 } = {}) {
  const resource = new URL(runtime.metadata.resource);
  const metadataPath = '/.well-known/oauth-protected-resource' + resource.pathname;
  const hosts = new Set([resource.host, `127.0.0.1:${port}`]);
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const end = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      if (!hosts.has(req.headers.host) || req.headers.origin) return end(403, { error: 'forbidden' });
      if (req.method === 'GET' && req.url === metadataPath) return end(200, runtime.metadata);
      if (req.method === 'GET' && req.url === '/healthz') return end(200, { mode: 'demo', liveExecution: false });
      if (req.url !== resource.pathname) return end(404, { error: 'not_found' });
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return end(405, { error: 'method_not_allowed' });
      }
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
        return end(415, { error: 'unsupported_media_type' });
      let bytes = 0;
      const chunks = [];
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 65536) { req.destroy(); return; }
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return end(400, { error: 'invalid_json' }); }
      await runtime.handle(req, res, body);
    } catch {
      if (!res.headersSent && !res.destroyed) end(500, { error: 'internal_error' });
      else res.destroy();
    }
  });
  return server;
}

export async function startDemo(env = process.env) {
  if (env.UNIDESK_DEMO_ENABLED !== 'true') throw Error('DEMO_DISABLED');
  const { UNIDESK_ISSUER: issuer, UNIDESK_RESOURCE: resource,
    UNIDESK_CLIENT_ID: clientId, UNIDESK_MEMBERSHIPS: raw } = env;
  const memberships = JSON.parse(raw || '[]');
  if (!Array.isArray(memberships) || memberships.length < 1 || memberships.length > 20)
    throw Error('MEMBERSHIP_REQUIRED');
  const map = new Map();
  for (const { subject, tenantId } of memberships) {
    if (![subject, tenantId].every(v => typeof v === 'string' && v.trim()) || map.has(subject))
      throw Error('INVALID_MEMBERSHIP');
    map.set(subject, tenantId);
  }
  if (!issuer || !resource || !clientId || new URL(resource).pathname !== '/mcp')
    throw Error('INVALID_CONFIG');
  const port = Number(env.UNIDESK_PORT || 8787);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('INVALID_PORT');
  const bind = env.UNIDESK_BIND || '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0'].includes(bind)) throw Error('INVALID_BIND');
  const { createDemoRuntime } = await import('./runtime.mjs');
  const { Server } = await import('@modelcontextprotocol/sdk/server/index.js');
  const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const { ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, McpError, ErrorCode } = await import('@modelcontextprotocol/sdk/types.js');
  const jose = await import('jose');
  let browserLab;
  if(env.UNIDESK_BROWSER_LAB_ENABLED==='true'){
    if(process.platform!=='linux' || bind!=='127.0.0.1') throw Error('BROWSER_LAB_LOCAL_LINUX_ONLY');
    const subject=env.UNIDESK_BROWSER_LAB_OWNER_SUBJECT;
    if(!subject || !map.has(subject)) throw Error('BROWSER_OWNER_MEMBERSHIP_REQUIRED');
    const {createWorker}=await import('./browser-live/browser-live.mjs');
    const worker=createWorker({python:env.UNIDESK_BROWSER_LAB_PYTHON,chromium:env.UNIDESK_BROWSER_LAB_CHROMIUM});
    browserLab={enabled:true,owner:{userId:subject,tenantId:map.get(subject)},worker};
  }
  let runtime;
  try{
    runtime = createDemoRuntime({ issuer, resource, clientId, jose, browserLab,
    sdk: { Server, StreamableHTTPServerTransport, ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, McpError, ErrorCode },
    resolveTenant: async ({ subject }) => map.get(subject) || null });
    const server = createHttpServer(runtime, { port });
    if(browserLab){
      server.once('close',()=>runtime.dispose());
      server.once('error',()=>runtime.dispose());
    }
    server.listen(port, bind);
    return server;
  }catch(err){browserLab?.worker.stop();throw err;}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startDemo().catch(() => { console.error('uni.desk demo startup refused'); process.exitCode = 1; });
}
