// Development adapter. No listener or live provider is enabled.
import { listTools, createToolDispatcher } from './mcp-tools.mjs';

export function createMcpAdapter({ engine, verifyToken, sdk, resource, issuer }) {
  for (const url of [resource, issuer]) {
    if (!url || new URL(url).protocol !== 'https:') throw Error('HTTPS_REQUIRED');
  }
  const metadata = Object.freeze({ resource, authorization_servers: [issuer],
    scopes_supported: ['unidesk:demo'], bearer_methods_supported: ['header'] });
  const call = createToolDispatcher({ engine, verifyRequest: async context => context });
  const tools = listTools().map(t => ({ ...t,
    securitySchemes: [{ type: 'oauth2', scopes: ['unidesk:demo'] }],
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['unidesk:demo'] }] } }));
  async function authorize(header) {
    const match = /^Bearer ([^\s,]+)$/i.exec(header || '');
    if (!match) return null;
    try {
      const actor = await verifyToken(match[1], { resource, issuer });
      if (!actor || !Array.isArray(actor.scopes) || !actor.scopes.includes('unidesk:demo') ||
        !['tenantId','userId'].every(k => typeof actor[k] === 'string' && actor[k].trim())) return null;
      return Object.freeze({ tenantId: actor.tenantId, userId: actor.userId,
        scopes: Object.freeze(['unidesk:demo']) });
    } catch { return null; }
  }
  async function handle(req, res, body) {
    const actor = await authorize(req.headers.authorization);
    if (!actor) {
      const url = new URL(resource);
      res.writeHead(401, { 'WWW-Authenticate':
        `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource${url.pathname}"`,
        'Cache-Control': 'no-store' });
      return res.end();
    }
    const server = new sdk.Server({ name: 'uni.desk', version: '0.1.0' },
      { capabilities: { tools: {} } });
    server.setRequestHandler(sdk.ListToolsRequestSchema, async () => ({ tools }));
    server.setRequestHandler(sdk.CallToolRequestSchema, async ({ params }) =>
      call(params.name, params.arguments ?? {}, actor));
    const transport = new sdk.StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => { void server.close().catch(() => {}); });
    await server.connect(transport);
    return transport.handleRequest(req, res, body);
  }
  return { metadata, handle };
}
