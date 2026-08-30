/**
 * ─── GoogleOAuthPlugin ──────────────────────────────────────────────────────
 * Decouples Google OAuth ID token verification and user account provisioning.
 */

import { BasePlugin } from '../base/BasePlugin.js';
import { OAuth2Client } from 'google-auth-library';
import { GOOGLE_CLIENT_ID } from '../../config.js';
import { getUserByGoogleId, getUserByEmail, createUser, linkGoogleAccount } from '../../services/db/users.js';
import { createSession } from '../../services/db/sessions.js';
import { logAudit } from '../../services/db/audit.js';

export class GoogleOAuthPlugin extends BasePlugin {
  constructor(clientId = GOOGLE_CLIENT_ID) {
    super({
      name: 'auth:google',
      version: '1.0.0',
      description: 'Google OAuth 2.0 Identity Token authentication provider'
    });
    this.clientId = clientId;
    this.oauthClient = new OAuth2Client(clientId);
  }

  getHooks() {
    return {
      'auth:authenticate': async ({ provider, credentials, ipAddress, userAgent }) => {
        if (provider !== 'google') return undefined;

        const { idToken } = credentials || {};
        if (!idToken) {
          throw new Error('Google ID Token credential is required.');
        }

        if (!this.clientId) {
          throw new Error('Google OAuth Client ID is not configured on this server.');
        }

        const ticket = await this.oauthClient.verifyIdToken({
          idToken,
          audience: this.clientId
        });

        const payload = ticket.getPayload();
        if (!payload) {
          throw new Error('Invalid Google ID Token payload.');
        }

        const { sub: googleId, email, name, picture } = payload;
        if (!email) {
          throw new Error('Google account does not provide a verified email.');
        }

        // 1. Look up user by Google ID
        let user = await getUserByGoogleId(googleId);

        // 2. If not found, look up by email and link
        if (!user) {
          user = await getUserByEmail(email);
          if (user) {
            await linkGoogleAccount(user.id, googleId);
          }
        }

        // 3. If still not found, auto-provision user
        if (!user) {
          user = await createUser({
            username: email.split('@')[0],
            email,
            displayName: name || email.split('@')[0],
            googleId,
            role: 'user',
            plan: 'free',
            avatarUrl: picture
          });
        }

        const token = await createSession({
          userId: user.id,
          ipAddress: ipAddress || '127.0.0.1',
          userAgent: userAgent || 'BoundaryIQ-Client'
        });

        await logAudit({
          userId: user.id,
          actorId: user.id,
          action: 'google_login',
          detail: { provider: 'google', email },
          ipAddress
        });

        return {
          user: {
            id: user.id,
            username: user.username,
            displayName: user.displayName || user.username,
            role: user.role,
            plan: user.plan || 'free',
            email: user.email
          },
          token
        };
      }
    };
  }
}
