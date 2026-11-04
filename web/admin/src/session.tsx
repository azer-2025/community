import { createContext, useContext } from 'react';
import type { Me, Role } from './api/auth';
import type { Meta } from './api/meta';

export interface Session {
  me: Me;
  meta: Meta;
  logout: () => void;
  can: (...roles: Role[]) => boolean;
}
export const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession 必须在登录后使用');
  return s;
}
