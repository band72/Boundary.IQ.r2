/**
 * ─── Auth Plugins Bundle ───────────────────────────────────────────────────
 * Aggregates and provides setup helpers for all auth & control plugins.
 */

import { LocalAuthPlugin } from './localAuthPlugin.js';
import { GoogleOAuthPlugin } from './googleOAuthPlugin.js';
import { AccessControlPlugin } from './accessControlPlugin.js';
import { defaultRegistry } from '../PluginRegistry.js';

export { LocalAuthPlugin } from './localAuthPlugin.js';
export { GoogleOAuthPlugin } from './googleOAuthPlugin.js';
export { AccessControlPlugin, CAPABILITY_RULES, PLAN_HIERARCHY } from './accessControlPlugin.js';

/**
 * Register all core authentication and access control plugins into the registry.
 * @param {import('../PluginRegistry.js').PluginRegistry} [registry=defaultRegistry]
 */
export async function registerAuthPlugins(registry = defaultRegistry) {
  const localAuth = new LocalAuthPlugin();
  const googleAuth = new GoogleOAuthPlugin();
  const accessControl = new AccessControlPlugin();

  await registry.register(localAuth);
  await registry.register(googleAuth);
  await registry.register(accessControl);

  return { localAuth, googleAuth, accessControl };
}
