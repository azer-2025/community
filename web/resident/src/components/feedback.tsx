import { CircleAlert, Hourglass } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { NavBar } from './NavBar';

/** 加载很快时不闪「加载中」：延迟 300ms 才淡入。 */
export function Loading({ text = '加载中' }: { text?: string }) {
  return (
    <div className="r-state loading">
      <span className="r-spinner" />
      {text}
    </div>
  );
}

export function Empty({ children = '暂时没有内容' }: { children?: ReactNode }) {
  return <div className="r-state">{children}</div>;
}

/** 请求失败：说清楚出了什么事，给一个重试按钮。 */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="r-state err">
      <CircleAlert size={32} strokeWidth={1.6} />
      <p>{message}</p>
      {onRetry && (
        <Button kind="ghost" onClick={onRetry}>
          重试
        </Button>
      )}
    </div>
  );
}

/** 还没开放的页面和服务。 */
export function ComingSoon({ title, back = true }: { title: string; back?: boolean }) {
  return (
    <div className="r-page">
      <NavBar title={title} back={back} />
      <div className="r-scroll">
        <div className="r-state soon">
          <Hourglass size={32} strokeWidth={1.6} />
          <p>{title}还在准备中</p>
          <small>开放后就能在这里使用</small>
        </div>
      </div>
    </div>
  );
}
