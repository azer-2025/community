import { CircleAlert, Hourglass, Inbox, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { NavBar } from './NavBar';

export function Empty({ children = '暂时没有内容' }: { children?: ReactNode }) {
  return (
    <div className="r-state-wrap">
      <div className="r-state">
        <span className="r-state-ic" aria-hidden="true">
          <Inbox size={24} strokeWidth={1.8} />
        </span>
        <div className="r-state-msg">{children}</div>
      </div>
    </div>
  );
}

/** 请求失败：苹果风格居中柔灰卡片 + 高光玻璃图标 + 纯黑重试主钮 + 可选次操作 */
export function ErrorState({
  title = '暂时无法打开',
  message,
  onRetry,
  retryLabel = '重试',
  secondary,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  secondary?: ReactNode;
}) {
  return (
    <div className="r-state-wrap" role="alert">
      <div className="r-state err">
        <span className="r-state-ic is-err" aria-hidden="true">
          <CircleAlert size={26} strokeWidth={1.9} />
        </span>
        <h3 className="r-state-title">{title}</h3>
        <p className="r-state-desc">{message}</p>
        {(onRetry || secondary) && (
          <div className="r-state-actions">
            {secondary}
            {onRetry && (
              <button type="button" className="r-state-primary" onClick={onRetry}>
                <RotateCcw size={15} strokeWidth={2.2} aria-hidden="true" />
                {retryLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** 还没开放的页面和服务。 */
export function ComingSoon({ title, back = true }: { title: string; back?: boolean }) {
  return (
    <div className="r-page">
      <NavBar title={title} back={back} />
      <div className="r-scroll">
        <div className="r-state-wrap">
          <div className="r-state soon">
            <span className="r-state-ic" aria-hidden="true">
              <Hourglass size={24} strokeWidth={1.8} />
            </span>
            <h3 className="r-state-title">{title}还在准备中</h3>
            <p className="r-state-desc">开放后就能在这里使用</p>
          </div>
        </div>
      </div>
    </div>
  );
}
