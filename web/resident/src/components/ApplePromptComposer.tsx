import { ArrowUp, Loader2 } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import './apple-prompt-composer.css';

export interface ApplePromptComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  ariaLabel?: string;
  maxLength?: number;
  loading?: boolean;
  disabled?: boolean;
  rows?: number;
  headerSlot?: ReactNode;
  leftActions?: ReactNode;
  className?: string;
  submitLabel?: string;
}

/**
 * 苹果风 AI Prompt Composer（参考 Planes AI Prompt Composer 布局与交互，无模型切换器）：
 * 顶部可选上下文/标签条 + 自适应高度无边框输入框 + 底部左侧轻工具槽 + 右侧黑色圆形弹性发送钮。
 */
export function ApplePromptComposer({
  value,
  onChange,
  onSubmit,
  placeholder = '输入你的问题…',
  ariaLabel = '输入内容',
  maxLength = 500,
  loading = false,
  disabled = false,
  rows = 1,
  headerSlot,
  leftActions,
  className = '',
  submitLabel = '发送',
}: ApplePromptComposerProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const canSend = !disabled && !loading && value.trim().length > 0;

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(140, Math.max(rows * 24 + 4, el.scrollHeight))}px`;
  }, [value, rows]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  const showCount = maxLength > 0 && value.length >= Math.floor(maxLength * 0.75);

  return (
    <div className={`ap-composer${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}>
      {headerSlot && <div className="ap-composer-head">{headerSlot}</div>}

      <textarea
        ref={taRef}
        className="ap-composer-input"
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={ariaLabel}
        enterKeyHint="send"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
      />

      <div className="ap-composer-bar">
        <div className="ap-composer-left">{leftActions}</div>
        <div className="ap-composer-right">
          {showCount && (
            <span className="ap-composer-count">
              {value.length}/{maxLength}
            </span>
          )}
          <button
            type="button"
            className="ap-composer-send"
            aria-label={loading ? '正在处理' : submitLabel}
            disabled={!canSend}
            onClick={() => {
              if (canSend) onSubmit();
            }}
          >
            {loading ? <Loader2 size={17} className="ap-composer-spin" /> : <ArrowUp size={18} strokeWidth={2.5} />}
          </button>
        </div>
      </div>
    </div>
  );
}
