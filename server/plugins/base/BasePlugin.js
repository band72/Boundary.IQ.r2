/**
 * ─── BasePlugin ─────────────────────────────────────────────────────────────
 * Abstract base class for all Boundary.IQ server plugins.
 * Enforces standardized lifecycle methods, metadata, and hook definitions.
 */

export class BasePlugin {
  /**
   * @param {Object} options
   * @param {string} options.name - Unique plugin name identifier (e.g., 'auth:local')
   * @param {string} [options.version='1.0.0'] - Semantic version string
   * @param {string} [options.description=''] - Brief human-readable description
   */
  constructor({ name, version = '1.0.0', description = '' } = {}) {
    if (!name) {
      throw new Error('Plugin must specify a unique "name".');
    }
    this.name = name;
    this.version = version;
    this.description = description;
    this.enabled = true;
    this.context = null;
  }

  /**
   * Lifecycle method called when the plugin is registered with the PluginRegistry.
   * @param {Object} context - Global server context, configs, or DB services.
   */
  async init(context) {
    this.context = context;
  }

  /**
   * Returns a map of hook names to handler functions.
   * Example:
   * {
   *   'auth:beforeLogin': async (data) => { ... },
   *   'auth:onLogin': async (user) => { ... },
   *   'access:checkPermission': (context) => { ... }
   * }
   * @returns {Record<string, Function|Array<Function>>}
   */
  getHooks() {
    return {};
  }

  /**
   * Lifecycle method called when the plugin is unregistered or server shuts down.
   */
  async destroy() {
    this.context = null;
  }
}
