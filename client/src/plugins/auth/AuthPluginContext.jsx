import { useMemo } from 'react';
import { userCan, CAPABILITIES } from './controls';
import { useAuthContext } from '../../context/AuthContext';
import { useCapability } from './useCapability';
import { AuthPluginContext } from './AuthPluginContextInstance';

export function AuthPluginProvider({ children }) {
  const { user } = useAuthContext();

  const value = useMemo(() => ({
    user,
    can: (capability) => userCan(user, capability),
    hasRole: (role) => {
      if (!user) return false;
      if (user.role === 'admin') return true;
      return Array.isArray(role) ? role.includes(user.role) : user.role === role;
    },
    hasPlan: (plan) => {
      if (!user) return false;
      if (user.role === 'admin') return true;
      return user.plan === plan;
    },
    capabilities: CAPABILITIES
  }), [user]);

  return (
    <AuthPluginContext.Provider value={value}>
      {children}
    </AuthPluginContext.Provider>
  );
}

/**
 * Declarative component to render content conditionally based on capability.
 * Example:
 *   <Can I="export:dxf" fallback={<UpgradeButton />}>
 *     <DxfExportButton />
 *   </Can>
 */
export function Can({ I, children, fallback = null }) {
  const { can } = useCapability();
  return can(I) ? <>{children}</> : <>{fallback}</>;
}
