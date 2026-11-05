import { ChevronLeft } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** 微信内置浏览器把 document.title 显示在顶栏，每页都要设。 */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/**
 * 页面顶栏：返回、标题、右侧操作。
 * 从公众号菜单、模板消息直接打开某一页时没有上一页，返回就回首页，不会退出居民端。
 */
export function NavBar({ title, back = true, right }: { title: string; back?: boolean; right?: ReactNode }) {
  const navigate = useNavigate();
  useTitle(title);
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  return (
    <header className="r-nav">
      {back ? (
        <button className="r-nav-back" onClick={goBack} aria-label="返回">
          <ChevronLeft size={26} strokeWidth={2} />
        </button>
      ) : (
        <span />
      )}
      <h1>{title}</h1>
      <div className="r-nav-right">{right}</div>
    </header>
  );
}
