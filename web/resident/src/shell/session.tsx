import { createContext, type ReactNode, useContext, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { kidsTokenStore } from '../api/client';

interface Session {
  /** 这台手机是否在儿童模式（docs/rules/children.md，D-207） */
  kids: boolean;
  /** 家长开启儿童模式：手机上的居民令牌换成儿童令牌 */
  enterKids: (token: string) => void;
  /** 退出儿童模式：删掉儿童令牌，家长要重新登录 */
  leaveKids: () => void;
}

const SessionCtx = createContext<Session>({ kids: false, enterKids: () => {}, leaveKids: () => {} });
export const useSession = () => useContext(SessionCtx);

/**
 * 居民会话。手机上有儿童令牌就是儿童模式：首页宫格只出标了 kids 的服务，别的服务和固定页面都回首页；
 * 后端也只认儿童令牌调成长伙伴，调别的服务一律 401（D-207），不只靠这里藏入口。
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [kids, setKids] = useState(() => !!kidsTokenStore.get());
  const value: Session = {
    kids,
    enterKids: (token) => {
      kidsTokenStore.enter(token);
      setKids(true);
    },
    leaveKids: () => {
      kidsTokenStore.leave();
      setKids(false);
    },
  };
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

/** 管家、我的、报修、通知这些固定页面儿童模式下不能进，直接打开也回首页（docs/rules/children.md）。 */
export function NotForKids({ children }: { children: ReactNode }) {
  const { kids } = useSession();
  return kids ? <Navigate to="/" replace /> : children;
}
