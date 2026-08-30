import { useContext } from 'react';
import { AuthPluginContext } from './AuthPluginContextInstance';

/**
 * Hook to access decoupled capability and permission checks in any component.
 * Example:
 *   const { can, hasRole } = useCapability();
 *   if (can('export:dxf')) { ... }
 */
export function useCapability() {
  return useContext(AuthPluginContext);
}
