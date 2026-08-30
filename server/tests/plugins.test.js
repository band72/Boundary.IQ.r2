import { describe, it, expect, beforeEach } from 'vitest';
import { BasePlugin, PluginRegistry, AccessControlPlugin, registerAuthPlugins } from '../plugins/index.js';

describe('Plugin Architecture & Separation of Concerns', () => {
  let registry;

  beforeEach(() => {
    registry = new PluginRegistry();
  });

  it('should register a custom plugin extending BasePlugin', async () => {
    class MockPlugin extends BasePlugin {
      constructor() {
        super({ name: 'mock:test', version: '1.2.0', description: 'Mock test plugin' });
        this.initializedWith = null;
      }
      async init(context) {
        this.initializedWith = context;
      }
    }

    const plugin = new MockPlugin();
    await registry.register(plugin);

    expect(registry.plugins.has('mock:test')).toBe(true);
    expect(registry.getPlugin('mock:test')).toBe(plugin);

    await registry.initAll({ dbService: 'mockDb' });
    expect(plugin.initializedWith).toEqual({ dbService: 'mockDb' });

    const list = registry.list();
    expect(list).toEqual([
      { name: 'mock:test', version: '1.2.0', description: 'Mock test plugin', enabled: true }
    ]);
  });

  it('should execute parallel hooks across multiple plugins', async () => {
    const logs = [];

    class AuditPluginA extends BasePlugin {
      constructor() { super({ name: 'audit:a' }); }
      getHooks() {
        return {
          'test:log': async (msg) => { logs.push(`A:${msg}`); return 'A'; }
        };
      }
    }

    class AuditPluginB extends BasePlugin {
      constructor() { super({ name: 'audit:b' }); }
      getHooks() {
        return {
          'test:log': async (msg) => { logs.push(`B:${msg}`); return 'B'; }
        };
      }
    }

    await registry.register(new AuditPluginA());
    await registry.register(new AuditPluginB());

    const results = await registry.executeParallel('test:log', 'hello');
    expect(results).toEqual(['A', 'B']);
    expect(logs).toContain('A:hello');
    expect(logs).toContain('B:hello');
  });

  it('should execute waterfall pipeline hooks sequentially', async () => {
    class FormatterA extends BasePlugin {
      constructor() { super({ name: 'format:a' }); }
      getHooks() {
        return {
          'text:clean': (text) => text.trim().toLowerCase()
        };
      }
    }

    class FormatterB extends BasePlugin {
      constructor() { super({ name: 'format:b' }); }
      getHooks() {
        return {
          'text:clean': (text) => `[CLEANED]: ${text}`
        };
      }
    }

    await registry.register(new FormatterA());
    await registry.register(new FormatterB());

    const result = await registry.executeWaterfall('text:clean', '   Hello World   ');
    expect(result).toBe('[CLEANED]: hello world');
  });

  it('should evaluate access control "CAN" capabilities properly', () => {
    const accessControl = new AccessControlPlugin();

    const freeUser = { role: 'user', plan: 'free' };
    const basicUser = { role: 'user', plan: 'basic' };
    const proUser = { role: 'user', plan: 'pro' };
    const adminUser = { role: 'admin', plan: 'free' };

    // 1. Free tier capabilities
    expect(accessControl.can(freeUser, 'solve:deed').granted).toBe(true);
    expect(accessControl.can(freeUser, 'traverse:compute').granted).toBe(true);

    // 2. Pro tier gated capabilities
    expect(accessControl.can(freeUser, 'export:dxf').granted).toBe(false);
    expect(accessControl.can(basicUser, 'export:dxf').granted).toBe(false);
    expect(accessControl.can(proUser, 'export:dxf').granted).toBe(true);

    // 3. Admin user overrides
    expect(accessControl.can(adminUser, 'export:dxf').granted).toBe(true);
    expect(accessControl.can(adminUser, 'admin:manage_users').granted).toBe(true);
    expect(accessControl.can(freeUser, 'admin:manage_users').granted).toBe(false);
  });

  it('should register all core auth plugins via registerAuthPlugins helper', async () => {
    await registerAuthPlugins(registry);
    expect(registry.plugins.has('auth:local')).toBe(true);
    expect(registry.plugins.has('auth:google')).toBe(true);
    expect(registry.plugins.has('auth:access_control')).toBe(true);

    // Test hook-based permission evaluation
    const check = await registry.executeBail('access:can', {
      user: { role: 'user', plan: 'pro' },
      capability: 'solve:batch'
    });
    expect(check.granted).toBe(true);
  });
});
