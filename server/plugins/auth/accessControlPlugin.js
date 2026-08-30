/**
 * ─── AccessControlPlugin ───────────────────────────────────────────────────
 * Decoupled capability, RBAC permissions, and subscription plan access controls ("CAN" controls).
 * Provides a clean `can(user, action, resource)` permission evaluation engine.
 */

import { BasePlugin } from '../base/BasePlugin.js';

// Plan hierarchy levels: free (0) < basic (1) < pro (2) < enterprise (3) < admin (99)
export const PLAN_HIERARCHY = {
  free: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
  admin: 99
};

// Default capability matrices by role and minimum subscription plan
export const CAPABILITY_RULES = {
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
  'admin:manage_users':      { minPlan: 'free',       allowedRoles: ['admin'] },
  'admin:change_global_ai':  { minPlan: 'free',       allowedRoles: ['admin'] },
  'admin:view_audit_logs':   { minPlan: 'free',       allowedRoles: ['admin'] }
};

export class AccessControlPlugin extends BasePlugin {
  constructor(customRules = {}) {
    super({
      name: 'auth:access_control',
      version: '1.0.0',
      description: 'Role-Based and Plan-Based Access Control ("CAN") Engine'
    });
    this.rules = { ...CAPABILITY_RULES, ...customRules };
  }

  /**
   * Register or override a capability rule dynamically.
   * @param {string} capability - e.g. 'export:dxf'
   * @param {{ minPlan?: string, allowedRoles?: string[] }} rule
   */
  defineCapability(capability, rule) {
    this.rules[capability] = { ...this.rules[capability], ...rule };
  }

  /**
   * Evaluate whether a user has permission to perform an action.
   * @param {Object} user - User object with { role, plan }
   * @param {string} capability - Capability key to check
   * @param {Object} [resource] - Optional resource context
   * @returns {{ granted: boolean, reason?: string }}
   */
  can(user, capability, resource = null) {
    if (!user) {
      return { granted: false, reason: 'Unauthenticated user.' };
    }

    // Administrators always have full system capabilities
    if (user.role === 'admin') {
      return { granted: true };
    }

    const rule = this.rules[capability];
    if (!rule) {
      // If capability isn't explicitly gated, default to allow authenticated users
      return { granted: true };
    }

    // 1. Check Role Restrictions
    if (rule.allowedRoles && !rule.allowedRoles.includes(user.role)) {
      return {
        granted: false,
        reason: `Role "${user.role}" is not permitted to perform "${capability}".`
      };
    }

    // 2. Check Plan Hierarchy Level
    if (rule.minPlan) {
      const userPlanRank = PLAN_HIERARCHY[user.plan?.toLowerCase()] ?? 0;
      const requiredPlanRank = PLAN_HIERARCHY[rule.minPlan.toLowerCase()] ?? 0;

      if (userPlanRank < requiredPlanRank) {
        return {
          granted: false,
          reason: `Action "${capability}" requires at least a "${rule.minPlan}" subscription plan (Current plan: "${user.plan || 'free'}").`
        };
      }
    }

    return { granted: true };
  }

  getHooks() {
    return {
      /**
       * Hook to evaluate permissions on demand.
       */
      'access:can': ({ user, capability, resource }) => {
        return this.can(user, capability, resource);
      },

      /**
       * Hook to attach computed capabilities array to user session payload.
       */
      'auth:decorateUser': (user) => {
        const capabilities = Object.keys(this.rules).filter(cap => this.can(user, cap).granted);
        return {
          ...user,
          capabilities
        };
      }
    };
  }
}
