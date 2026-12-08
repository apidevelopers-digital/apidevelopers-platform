import { createMissionEngine } from './mission-engine.mjs';
import { createKeycloakVerifier } from './keycloak-auth.mjs';
import { createMcpAdapter } from './mcp-http.mjs';

// Composition only. No listener, live provider, or default membership.
export function createDemoRuntime({ issuer, resource, clientId, jose, sdk, resolveTenant }) {
  if (typeof resolveTenant !== 'function') throw new Error('MEMBERSHIP_REQUIRED');
  for (const name of ['Server', 'StreamableHTTPServerTransport']) {
    if (typeof sdk?.[name] !== 'function') throw new Error('MCP_SDK_REQUIRED');
  }
  if (!sdk.ListToolsRequestSchema || !sdk.CallToolRequestSchema)
    throw new Error('MCP_SCHEMAS_REQUIRED');
  if (typeof jose?.jwtVerify !== 'function' || typeof jose?.createRemoteJWKSet !== 'function')
    throw new Error('JOSE_REQUIRED');
  const verifyToken = createKeycloakVerifier({ issuer, resource, clientId, jose, resolveTenant });
  const engine = createMissionEngine();
  const { metadata, handle } = createMcpAdapter({ engine, verifyToken, sdk, resource, issuer });
  return Object.freeze({ metadata, handle });
}
