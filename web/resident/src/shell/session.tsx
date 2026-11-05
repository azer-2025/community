import { createContext, type ReactNode, useContext } from 'react';

interface Session {
  /** 这台手机是否在儿童模式（docs/rules/children.md） */
  kids: boolean;
}

const NOT_KIDS: Session = { kids: false };
const SessionCtx = createContext<Session>(NOT_KIDS);
export const useSession = () => useContext(SessionCtx);

/**
 * 居民会话。儿童模式标记由居民令牌带出（A3-05 留字段，B2-52 做开关）；
 * 令牌接上之前一律是非儿童模式。首页宫格和服务路由都按这里的 kids 过滤。
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  return <SessionCtx.Provider value={NOT_KIDS}>{children}</SessionCtx.Provider>;
}
