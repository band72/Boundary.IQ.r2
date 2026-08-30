/**
 * ─── LocalAuthPlugin ────────────────────────────────────────────────────────
 * Decouples traditional username & password authentication.
 */

import { BasePlugin } from '../base/BasePlugin.js';
import { getUserByUsername, verifyPassword } from '../../services/db/users.js';
import { createSession } from '../../services/db/sessions.js';
import { logAudit } from '../../services/db/audit.js';

export class LocalAuthPlugin extends BasePlugin {
  constructor() {
    super({
      name: 'auth:local',
      version: '1.0.0',
      description: 'Local username and password authentication provider'
    });
  }

  getHooks() {
    return {
      /**
       * Primary credential validation strategy for 'local' auth provider.
       */
      'auth:authenticate': async ({ provider, credentials, ipAddress, userAgent }) => {
        if (provider !== 'local') return undefined; // Bail if not our provider

        const { username, password } = credentials || {};
        if (!username || !password) {
          throw new Error('Username and password are required.');
        }

        const user = await getUserByUsername(username);
        if (!user) {
          throw new Error('Invalid username or password.');
        }

        if (user.isActive === 0) {
          throw new Error('This account has been disabled. Please contact support.');
        }

        const isValid = await verifyPassword(user, password);
        if (!isValid) {
          throw new Error('Invalid username or password.');
        }

        // Create user session token
        const token = await createSession({
          userId: user.id,
          ipAddress: ipAddress || '127.0.0.1',
          userAgent: userAgent || 'BoundaryIQ-Client'
        });

        // Audit log entry
        await logAudit({
          userId: user.id,
          actorId: user.id,
          action: 'login',
          detail: { provider: 'local', username: user.username },
          ipAddress
        });

        return {
          user: {
            id: user.id,
            username: user.username,
            displayName: user.displayName || user.username,
            role: user.role,
            plan: user.plan || 'free',
            email: user.email || user.username
          },
          token
        };
      }
    };
  }
}
