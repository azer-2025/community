import { createContext, useContext } from 'react';
import type { Me } from './api/enterprise';

export interface Session {
  me: Me;
  logout: () => void;
  /** 改了自己的姓名等之后重新取 me */
  refresh: () => void;
}
export const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession 必须在登录后使用');
  return s;
}
