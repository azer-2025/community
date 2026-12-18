import { ChevronLeft } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** 导航栈注入的退回回调：在统一导航栈里点击顶栏返回，与左边缘右滑共用同一套逐级出栈动画。 */
export const StackBackContext = createContext<(() => void) | null>(null);

export const useStackBack = () => useContext(StackBackContext);

/** 微信内置浏览器把 document.title 显示在顶栏，每页都要设。 */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/**
 * 页面顶栏：iOS 半透明毛玻璃圆形返回钮 + 右侧胶囊操作 + 大标题（对齐 demo/Layout.tsx 的 SubPage）。
 * 从公众号菜单、模板消息直接打开某一页时没有上一页，返回自动落回父级或首页，不会退出居民端。
 */
export function NavBar({
  title,
  back = true,
  right,
  compact = false,
  onBack,
}: {
  title: string;
  back?: boolean;
  right?: ReactNode;
  compact?: boolean;
  onBack?: () => void;
}) {
  const navigate = useNavigate();
  const stackBack = useContext(StackBackContext);
  useTitle(title);

  const goBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (stackBack) {
      stackBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };

  return (
    <header className={`r-nav ap-nav${compact ? ' ap-nav-compact' : ''}`}>
      <div className="ap-nav-bar">
        {back ? (
          <button type="button" className="r-nav-back dm-cb dm-glass ap-glass-btn" onClick={goBack} aria-label="返回">
            <ChevronLeft size={24} strokeWidth={2} />
          </button>
        ) : (
          <span className="ap-nav-spacer" />
        )}
        {compact && <h1 className="ap-nav-inline-title">{title}</h1>}
        <div className="r-nav-right ap-nav-right">{right}</div>
      </div>
      {!compact && (
        <div className="ap-lt">
          <h1>{title}</h1>
        </div>
      )}
    </header>
  );
}
