// Keycloak JWT verification adapter. No live endpoint or credentials.
export function createKeycloakVerifier({issuer, resource, clientId, jose, resolveTenant}) {
  for (const value of [issuer, resource]) {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || value.endsWith('/'))
      throw new Error('INVALID_URL');
  }
  if (!clientId || typeof resolveTenant !== 'function') throw new Error('INVALID_CONFIG');
  const keys = jose.createRemoteJWKSet(new URL(issuer + '/protocol/openid-connect/certs'));
  return async function verifyToken(token, context) {
    try {
      if (context?.issuer !== issuer || context?.resource !== resource ||
          typeof token !== 'string' || token.length > 16384) return null;
      const {payload: p} = await jose.jwtVerify(token, keys, {
        issuer, audience: resource, algorithms: ['RS256'],
        requiredClaims: ['iss','aud','sub','exp','iat','azp','typ','scope']
      });
      if (p.typ !== 'Bearer' || p.azp !== clientId || typeof p.sub !== 'string' || !p.sub.trim()) return null;
      if (typeof p.scope !== 'string' || !p.scope.split(/\s+/).includes('unidesk:demo')) return null;
      const tenantId = await resolveTenant({issuer, subject: p.sub});
      if (typeof tenantId !== 'string' || !tenantId.trim()) return null;
      return Object.freeze({tenantId, userId: p.sub, scopes: Object.freeze(['unidesk:demo'])});
    } catch {
      return null;
    }
  };
}
