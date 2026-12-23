import { createContext, useContext } from 'react';
import type { Me } from './api/merchant';

export interface Session {
  me: Me;
  setMe: (me: Me) => void;
  logout: () => void;
  can: (...roles: ('owner' | 'clerk')[]) => boolean;
}
export const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession 必须在登录后使用');
  return s;
}
