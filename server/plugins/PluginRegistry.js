/**
 * ─── PluginRegistry ─────────────────────────────────────────────────────────
 * Central orchestrator and lifecycle manager for Boundary.IQ plugins.
 * Supports plugin registration, dependency injection, and synchronous/asynchronous hook execution.
 */

import { createChildLogger } from '../logger.js';
import { BasePlugin } from './base/BasePlugin.js';

const log = createChildLogger('plugins');

export class PluginRegistry {
  constructor() {
    /** @type {Map<string, BasePlugin>} */
    this.plugins = new Map();
    /** @type {Map<string, Array<{ pluginName: string, handler: Function, priority: number }>>} */
    this.hooks = new Map();
    this.initialized = false;
    this.context = {};
  }

  /**
   * Set global dependency context to be passed down to plugins during init.
   * @param {Object} context
   */
  setContext(context = {}) {
    this.context = { ...this.context, ...context };
  }

  /**
   * Register a new plugin instance.
   * @param {BasePlugin} plugin
   * @param {Object} [options]
   * @param {number} [options.priority=10] - Higher priority runs earlier in hook pipelines
   */
  async register(plugin, options = {}) {
    if (!(plugin instanceof BasePlugin)) {
      throw new Error(`Plugin "${plugin?.name || 'unknown'}" must extend BasePlugin.`);
    }

    if (this.plugins.has(plugin.name)) {
      log.warn({ plugin: plugin.name }, 'Plugin is already registered. Overwriting registration.');
      await this.unregister(plugin.name);
    }

    this.plugins.set(plugin.name, plugin);

    // Initialize if registry is active
    if (this.initialized) {
      await plugin.init(this.context);
    }

    // Bind declared hooks
    const hooks = plugin.getHooks() || {};
    for (const [hookName, handlerOrArray] of Object.entries(hooks)) {
      const handlers = Array.isArray(handlerOrArray) ? handlerOrArray : [handlerOrArray];
      for (const handler of handlers) {
        this.addHook(hookName, plugin.name, handler, options.priority || 10);
      }
    }

    log.info({ plugin: plugin.name, version: plugin.version }, 'Plugin successfully registered');
    return this;
  }

  /**
   * Unregister a plugin and remove all its bound hooks.
   * @param {string} pluginName
   */
  async unregister(pluginName) {
    const plugin = this.plugins.get(pluginName);
    if (!plugin) return false;

    try {
      await plugin.destroy();
    } catch (err) {
      log.error({ plugin: pluginName, err: err.message }, 'Error during plugin destruction');
    }

    this.plugins.delete(pluginName);

    // Remove hooks associated with this plugin
    for (const [hookName, list] of this.hooks.entries()) {
      this.hooks.set(hookName, list.filter(h => h.pluginName !== pluginName));
    }

    log.info({ plugin: pluginName }, 'Plugin unregistered');
    return true;
  }

  /**
   * Internal helper to register a hook listener.
   */
  addHook(hookName, pluginName, handler, priority = 10) {
    if (!this.hooks.has(hookName)) {
      this.hooks.set(hookName, []);
    }
    const list = this.hooks.get(hookName);
    list.push({ pluginName, handler, priority });
    // Sort descending by priority (higher priority executes first)
    list.sort((a, b) => b.priority - a.priority);
  }

  /**
   * Execute an asynchronous parallel hook across all registered listeners.
   * Listeners run concurrently; returns array of results.
   * @param {string} hookName
   * @param {...any} args
   */
  async executeParallel(hookName, ...args) {
    const listeners = this.hooks.get(hookName) || [];
    return Promise.all(
      listeners.map(async ({ pluginName, handler }) => {
        try {
          return await handler(...args);
        } catch (err) {
          log.error({ hookName, pluginName, err: err.message }, 'Error executing parallel hook');
          throw err;
        }
      })
    );
  }

  /**
   * Execute a waterfall/pipe hook where each listener transforms and returns the payload sequentially.
   * @param {string} hookName
   * @param {any} initialValue
   * @param {...any} additionalArgs
   */
  async executeWaterfall(hookName, initialValue, ...additionalArgs) {
    const listeners = this.hooks.get(hookName) || [];
    let current = initialValue;
    for (const { pluginName, handler } of listeners) {
      try {
        current = await handler(current, ...additionalArgs);
      } catch (err) {
        log.error({ hookName, pluginName, err: err.message }, 'Error in waterfall hook pipeline');
        throw err;
      }
    }
    return current;
  }

  /**
   * Execute a filter/bail hook. If any listener returns a non-undefined result (or boolean false/true),
   * returns that early result.
   * @param {string} hookName
   * @param {...any} args
   */
  async executeBail(hookName, ...args) {
    const listeners = this.hooks.get(hookName) || [];
    for (const { pluginName, handler } of listeners) {
      try {
        const result = await handler(...args);
        if (result !== undefined) {
          return result;
        }
      } catch (err) {
        log.error({ hookName, pluginName, err: err.message }, 'Error executing bail hook');
        throw err;
      }
    }
    return undefined;
  }

  /**
   * Initialize all registered plugins.
   */
  async initAll(context = {}) {
    this.setContext(context);
    for (const [name, plugin] of this.plugins.entries()) {
      try {
        await plugin.init(this.context);
      } catch (err) {
        log.error({ plugin: name, err: err.message }, 'Failed to initialize plugin');
      }
    }
    this.initialized = true;
    log.info({ count: this.plugins.size }, 'All plugins initialized');
  }

  /**
   * Get a plugin instance by name.
   * @param {string} name
   * @returns {BasePlugin|undefined}
   */
  getPlugin(name) {
    return this.plugins.get(name);
  }

  /**
   * List all registered plugin metadata.
   */
  list() {
    return Array.from(this.plugins.values()).map(p => ({
      name: p.name,
      version: p.version,
      description: p.description,
      enabled: p.enabled,
    }));
  }
}

// Global default singleton registry instance
export const defaultRegistry = new PluginRegistry();
