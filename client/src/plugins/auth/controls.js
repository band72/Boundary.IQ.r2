/**
 * ─── Client Access Control ("CAN") Engine ──────────────────────────────────
 * Decoupled client-side capability rules and permission evaluators.
 */

export const PLAN_HIERARCHY = {
  free: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
  admin: 99
};

export const CAPABILITIES = {
  // Free tier basic features
  'solve:deed':              { minPlan: 'free',       allowedRoles: ['user', 'pro', 'admin'] },
  'traverse:compute':        { minPlan: 'free',       allowedRoles: ['user', 'pro', 'admin'] },
  'map:view':                { minPlan: 'free',       allowedRoles: ['user', 'pro', 'admin'] },
  'writer:legal':            { minPlan: 'free',       allowedRoles: ['user', 'pro', 'admin'] },

  // Basic tier features
  'solve:batch:basic':       { minPlan: 'basic',      allowedRoles: ['user', 'pro', 'admin'] },
  'export:basic_csv':        { minPlan: 'basic',      allowedRoles: ['user', 'pro', 'admin'] },

  // Pro tier features
  'solve:batch':             { minPlan: 'pro',        allowedRoles: ['user', 'pro', 'admin'] },
  'export:dxf':              { minPlan: 'pro',        allowedRoles: ['user', 'pro', 'admin'] },
  'plat:lookup':             { minPlan: 'pro',        allowedRoles: ['user', 'pro', 'admin'] },
  'scripting:cogo':          { minPlan: 'pro',        allowedRoles: ['user', 'pro', 'admin'] },
  'print:blueprint':         { minPlan: 'pro',        allowedRoles: ['user', 'pro', 'admin'] },

  // Enterprise & Admin tier features
  'team:manage':             { minPlan: 'enterprise', allowedRoles: ['user', 'pro', 'admin'] },
  'api:unlimited':           { minPlan: 'enterprise', allowedRoles: ['user', 'pro', 'admin'] },
  'admin:panel':             { minPlan: 'free',       allowedRoles: ['admin'] },
  'admin:manage_users':      { minPlan: 'free',       allowedRoles: ['admin'] }
};

/**
 * Check if the user can perform a capability on the client.
 * @param {Object} user - User object { role, plan }
 * @param {string} capability - Capability key
 * @returns {boolean}
 */
export function userCan(user, capability) {
  if (!user) return false;
  if (user.role === 'admin') return true;

  const rule = CAPABILITIES[capability];
  if (!rule) return true;

  if (rule.allowedRoles && !rule.allowedRoles.includes(user.role)) {
    return false;
  }

  if (rule.minPlan) {
    const userPlanRank = PLAN_HIERARCHY[user.plan?.toLowerCase()] ?? 0;
    const minPlanRank = PLAN_HIERARCHY[rule.minPlan.toLowerCase()] ?? 0;
    if (userPlanRank < minPlanRank) return false;
  }

  return true;
}
