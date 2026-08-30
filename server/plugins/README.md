# Boundary.IQ — Plugin Architecture & Separation of Concerns

This directory provides a decoupled, modular plugin architecture for Boundary.IQ to separate core business logic, authentication methods, access control policies, and future extensions.

---

## 📁 Directory Structure

```
server/plugins/
├── base/
│   └── BasePlugin.js          # Abstract base class with lifecycle contracts
├── auth/
│   ├── index.js               # Auth plugins aggregator
│   ├── localAuthPlugin.js     # Username/password authentication provider
│   ├── googleOAuthPlugin.js   # Google OAuth 2.0 verification provider
│   └── accessControlPlugin.js # "CAN" capability and RBAC/Plan access control engine
├── PluginRegistry.js          # Registry, hook dispatcher, and lifecycle runner
├── index.js                   # Unified export surface
└── README.md                  # Architecture & developer guide
```

---

## 🚀 Key Concepts & Best Practices

### 1. The `BasePlugin` Lifecycle
Every plugin extends [`BasePlugin`](file:///home/artwalk/boundary.iq.r2/server/plugins/base/BasePlugin.js) and implements:
- `name`: Unique namespaced identifier (e.g. `'auth:local'`, `'export:geojson'`).
- `version`: Semantic version string.
- `init(context)`: Called upon registration to inject global services/database contexts.
- `getHooks()`: Declares event hooks and pipeline filters.
- `destroy()`: Cleanup handler when unregistering.

```javascript
import { BasePlugin } from './base/BasePlugin.js';

export class CustomExportPlugin extends BasePlugin {
  constructor() {
    super({
      name: 'export:custom_cad',
      version: '1.0.0',
      description: 'Custom CAD format export provider'
    });
  }

  getHooks() {
    return {
      'export:formatList': (list) => [...list, 'CUSTOM_CAD'],
      'export:generate': async ({ format, data }) => {
        if (format === 'CUSTOM_CAD') {
          return generateCustomCad(data);
        }
      }
    };
  }
}
```

---

### 2. Access Control ("CAN") Engine
The [`AccessControlPlugin`](file:///home/artwalk/boundary.iq.r2/server/plugins/auth/accessControlPlugin.js) decouples role and subscription gating from route handlers:

```javascript
import { defaultRegistry } from './PluginRegistry.js';

// Evaluate if a user can execute an action:
const accessControl = defaultRegistry.getPlugin('auth:access_control');
const check = accessControl.can(user, 'solve:batch');

if (!check.granted) {
  return res.status(403).json({ error: check.reason });
}
```

Or via hook dispatching:
```javascript
const check = await defaultRegistry.executeBail('access:can', {
  user: req.user,
  capability: 'export:dxf'
});
```

---

### 3. Hook Dispatching Types
- **Parallel (`executeParallel`)**: Runs all listeners concurrently (e.g. audit logs, notifications).
- **Waterfall (`executeWaterfall`)**: Sequentially transforms data (e.g. OCR text cleaners, course filters).
- **Bail / First Match (`executeBail`)**: Returns the first non-undefined result (e.g. auth strategies, custom parsers).
