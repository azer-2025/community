import { CircleAlert, Hourglass } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { NavBar } from './NavBar';

const ROWS = [0, 1, 2, 3, 4];
const CELLS = [0, 1, 2, 3, 4, 5];

/**
 * 加载中：骨架屏，先把内容的大致样子画出来（灰块 .sk 的样式在 index.html，首屏也用它）。
 * - list：一行行列表，默认；grid：作品、照片这类宫格；spinner：看大图这类黑底页面，只转个圈。
 * 加载很快时不闪：延迟 300ms 才淡入。
 */
export function Loading({ variant = 'list' }: { variant?: 'list' | 'grid' | 'spinner' }) {
  if (variant === 'spinner') {
    return (
      <div className="r-state loading" role="status" aria-label="加载中">
        <span className="r-spinner" />
      </div>
    );
  }
  return (
    <div className={`r-skel ${variant}`} role="status" aria-label="加载中">
      {variant === 'grid'
        ? CELLS.map((i) => <i key={i} className="sk" />)
        : ROWS.map((i) => (
            <div key={i} className="r-skel-row">
              <i className="sk" />
              <div>
                <i className="sk" />
                <i className="sk" />
              </div>
            </div>
          ))}
    </div>
  );
}

/** 整页还没下完（进服务时按需下载页面代码）：顶栏加列表的骨架，和 index.html 的首屏骨架一个样子，立刻显示不延迟。 */
export function PageLoading() {
  return (
    <div className="r-page">
      <div className="r-nav r-skel-nav">
        <i className="sk" />
      </div>
      <div className="r-skel list now" role="status" aria-label="加载中">
        {ROWS.map((i) => (
          <div key={i} className="r-skel-row">
            <i className="sk" />
            <div>
              <i className="sk" />
              <i className="sk" />
            </div>
          </div>
        ))}
      </div>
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
