import { createContext } from 'react';

export const AuthPluginContext = createContext({
  can: () => false,
  hasRole: () => false,
  hasPlan: () => false,
  user: null
});
