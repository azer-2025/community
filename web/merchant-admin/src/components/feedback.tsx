import type { ReactNode } from 'react';

export function Empty({ children = '暂无数据' }: { children?: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** 加载很快时不闪「加载中」：延迟 300ms 才淡入。 */
export function Loading() {
  return (
    <div className="empty loading">
      <span className="spinner" /> 加载中
    </div>
  );
}
