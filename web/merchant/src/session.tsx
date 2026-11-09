import { createContext, useContext } from 'react';
import type { Me } from './api/merchant';

export interface Session {
  me: Me;
  /** 资料、营业执照改了之后重新取一次 */
  setMe: (me: Me) => void;
  logout: () => void;
}
export const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession 必须在登录后使用');
  return s;
}
