import { randomUUID } from 'node:crypto';

// Inert prototype. Identity must come from verified server-side auth.
// Never expose this module directly as an unauthenticated endpoint.
const plans = Object.freeze({
  'email.review': Object.freeze(['email.search', 'email.summarize', 'email.draft.preview']),
  'service.review': Object.freeze(['service.read', 'service.summarize'])
});
const fail = (code) => { throw new Error(code); };
export function createMissionEngine({ now = Date.now, id = randomUUID } = {}) {
  const records = new Map();
  const identity = (actor) => {
    if (!actor || !['tenantId','userId'].every(k =>
      typeof actor[k] === 'string' && actor[k].trim().length > 0))
      fail('UNAUTHENTICATED');
    return [actor.tenantId, actor.userId];
  };
  const owned = (actor, missionId) => {
    const [tenant, user] = identity(actor);
    const m = records.get(missionId);
    if (!m || m.tenant !== tenant || m.user !== user) fail('NOT_FOUND');
    if (m.state === 'draft' && now() >= m.expiresAt) m.state = 'expired';
    return m;
  };
  const view = (m) => ({
    id: m.id, objective: m.objective, state: m.state,
    expiresAt: m.expiresAt, mode: 'simulation', risk: 'R3',
    steps: [...plans[m.objective]], realExecution: false
  });
  return Object.freeze({
    create(actor, objective, ttlMs = 300000) {
      const [tenant, user] = identity(actor);
      if (!Object.hasOwn(plans, objective)) fail('UNSUPPORTED_OBJECTIVE');
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 900000)
        fail('INVALID_TTL');
      const missionId = id();
      if (records.has(missionId)) fail('ID_COLLISION');
      const m = { id: missionId, tenant, user, objective,
        state: 'draft', expiresAt: now() + ttlMs };
      records.set(missionId, m);
      return view(m);
    },
    preview(actor, missionId) {
      const m = owned(actor, missionId);
      if (m.state !== 'draft') fail('MISSION_INACTIVE');
      return view(m);
    },
    status(actor, missionId) { return view(owned(actor, missionId)); },
    stop(actor, missionId) {
      const m = owned(actor, missionId);
      if (m.state === 'draft') m.state = 'stopped';
      return view(m);
    }
  });
}
