import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../components/NavBar';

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
  useTitle(title);

  const goBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };

  return (
    <header className={`r-nav fa-local-nav ap-nav${compact ? ' ap-nav-compact' : ''}`}>
      <div className="ap-nav-bar">
        {back ? (
          <button type="button" className="r-nav-back ap-glass-btn" onClick={goBack} aria-label="返回">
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
