// Development adapter. No listener or live provider is enabled.
import { listTools, createToolDispatcher } from './mcp-tools.mjs';
import {configureBrowserLab, browserLabAccess, createBrowserLab, BROWSER_SCOPE} from './browser-live/browser-lab-config.mjs';

export function createMcpAdapter({ engine, verifyToken, sdk, resource, issuer, browserLab }) {
  for (const url of [resource, issuer]) {
    if (!url || new URL(url).protocol !== 'https:') throw Error('HTTPS_REQUIRED');
  }
  const cfg=configureBrowserLab(browserLab);
  if(cfg.enabled && (!sdk.ListResourcesRequestSchema || !sdk.ReadResourceRequestSchema || !sdk.McpError || !sdk.ErrorCode))
    throw Error('BROWSER_RESOURCE_SDK_REQUIRED');
  const browser=createBrowserLab(cfg);
  const metadata = Object.freeze({ resource, authorization_servers: [issuer],
    scopes_supported: cfg.enabled ? ['unidesk:demo', BROWSER_SCOPE] : ['unidesk:demo'], bearer_methods_supported: ['header'] });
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
        scopes: Object.freeze(browserLabAccess(cfg,actor) ? ['unidesk:demo', BROWSER_SCOPE] : ['unidesk:demo']) });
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
    const allowed=browserLabAccess(cfg,actor);
    const securitySchemes=[{type:'oauth2',scopes:['unidesk:demo',BROWSER_SCOPE]}];
    const browserTools=browser.listTools(actor).map(t=>({...t,securitySchemes,
      _meta:{...t._meta,securitySchemes}}));
    const server = new sdk.Server({ name: 'uni.desk', version: '0.1.0' },
      { capabilities: { tools: {}, ...(cfg.enabled ? {resources:{}} : {}) } });
    server.setRequestHandler(sdk.ListToolsRequestSchema, async () => ({ tools:[...tools,...browserTools] }));
    server.setRequestHandler(sdk.CallToolRequestSchema, async ({params}) => {
      if(typeof params.name==='string' && params.name.startsWith('browser_')){
        try {
          if(!allowed) throw Error('REQUEST_REJECTED');
          return await browser.callTool(actor,params.name,params.arguments??{});
        } catch {return {isError:true,content:[{type:'text',text:'REQUEST_REJECTED'}]};}
      }
      return call(params.name,params.arguments??{},actor);
    });
    if(cfg.enabled){
      server.setRequestHandler(sdk.ListResourcesRequestSchema,async()=>({resources:browser.listResources(actor)}));
      server.setRequestHandler(sdk.ReadResourceRequestSchema,async({params})=>{
        try {return browser.readResource(actor,params.uri);}
        catch {throw new sdk.McpError(sdk.ErrorCode.InvalidParams,'Resource unavailable');}
      });
    }
    const transport = new sdk.StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => { void server.close().catch(() => {}); });
    await server.connect(transport);
    return transport.handleRequest(req, res, body);
  }
  return { metadata, handle };
}
