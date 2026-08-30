/**
 * ─── Boundary.IQ Plugin Architecture ───────────────────────────────────────
 * Main entry point for server plugins.
 */

export { BasePlugin } from './base/BasePlugin.js';
export { PluginRegistry, defaultRegistry } from './PluginRegistry.js';
export * from './auth/index.js';
export * from './aliquot/index.js';
