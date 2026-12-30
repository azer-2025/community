import {
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  RotateCcw,
  Share,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import './ai-elements.css';

export type ButlerModelMode = 'think' | 'fast';

const MODEL_OPTIONS: { id: ButlerModelMode; label: string; short: string; desc: string }[] = [
  { id: 'think', label: '深度思考', short: '深度思考', desc: '展示推理步骤，适合复杂办事与规划' },
  { id: 'fast', label: '快速回复', short: '快速回复', desc: '低延迟直出结论，适合日常轻问答' },
];

/** shadcn/ui AI Elements · ModelSelector */
export function AiModelSelector({ mode, onChange }: { mode: ButlerModelMode; onChange: (m: ButlerModelMode) => void }) {
  const [open, setOpen] = useState(false);
  const current = MODEL_OPTIONS.find((m) => m.id === mode) ?? MODEL_OPTIONS[0];
  return (
    <div className="aie-model-wrap">
      <button
        type="button"
        className="aie-model-trigger"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
      >
        {mode === 'think' ? <Sparkles size={14} strokeWidth={2.1} /> : <Zap size={14} strokeWidth={2.1} />}
        <span>澍智管家 · {current.short}</span>
        <ChevronDown size={14} strokeWidth={2} className="aie-chev" />
      </button>
      {open && (
        <>
          <button
            type="button"
            className="aie-model-backdrop"
            aria-label="关闭模式选择"
            onClick={() => setOpen(false)}
          />
          <div className="aie-model-pop" role="listbox" aria-label="管家推理模式">
            {MODEL_OPTIONS.map((opt) => {
              const active = opt.id === mode;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`aie-model-opt${active ? ' is-on' : ''}`}
                  onClick={() => {
                    onChange(opt.id);
                    setOpen(false);
                  }}
                >
                  <span className="aie-model-opt-ic" aria-hidden="true">
                    {opt.id === 'think' ? <Sparkles size={14} strokeWidth={2} /> : <Zap size={14} strokeWidth={2} />}
                  </span>
                  <span className="aie-model-opt-body">
                    <b>{opt.label}</b>
                    <small>{opt.desc}</small>
                  </span>
                  {active && <Check size={15} strokeWidth={2.4} />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** shadcn/ui AI Elements · Reasoning + ChainOfThought */
export function AiReasoning({ streaming, seconds, steps }: { streaming: boolean; seconds: number; steps: string[] }) {
  const [open, setOpen] = useState(streaming);

  useEffect(() => {
    if (streaming) setOpen(true);
    else {
      const t = window.setTimeout(() => setOpen(false), 320);
      return () => window.clearTimeout(t);
    }
  }, [streaming]);

  return (
    <div className="aie-reasoning">
      <button
        type="button"
        className={`aie-reasoning-trigger${streaming ? ' is-streaming' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Brain size={14} strokeWidth={2} />
        <span>{streaming ? '正在思考…' : `已思考 ${Math.max(1, seconds)} 秒`}</span>
        <ChevronDown size={13} strokeWidth={2} className={`aie-reasoning-chev${open ? ' is-open' : ''}`} />
      </button>
      <div className={`aie-collapse${open ? ' is-open' : ''}`}>
        <div className="aie-collapse-in">
          <div className="aie-reasoning-body">
            {steps.map((step, idx) => {
              const isLast = idx === steps.length - 1;
              const cls = streaming && isLast ? 'is-active' : 'is-done';
              return (
                <div key={step} className={`aie-cot-step ${cls}`}>
                  <i className="aie-cot-dot" aria-hidden="true" />
                  <span>{step}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface AiToolAction {
  kind: string;
  badge: string;
  title: string;
  subtitle: string;
  to: string;
  cta: string;
}

/** shadcn/ui AI Elements · Tool（可折叠工具调用卡片） */
export function AiToolCard({ action, onNavigate }: { action: AiToolAction; onNavigate: (to: string) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="aie-tool">
      <button type="button" className="aie-tool-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="aie-tool-ic" aria-hidden="true">
          <Wrench size={14} strokeWidth={2} />
        </span>
        <span className="aie-tool-name">{action.badge || action.title}</span>
        <span className="aie-tool-status">
          <CheckCircle2 size={12} strokeWidth={2.3} />
          已完成
        </span>
        <ChevronDown size={14} strokeWidth={2} className={`aie-reasoning-chev${open ? ' is-open' : ''}`} />
      </button>
      <div className={`aie-collapse${open ? ' is-open' : ''}`}>
        <div className="aie-collapse-in">
          <div className="aie-tool-body">
            <div className="aie-tool-meta">
              <small>执行结果</small>
              <p>
                <strong>{action.title}</strong>
                {action.subtitle ? ` · ${action.subtitle}` : ''}
              </p>
            </div>
            <button type="button" className="aie-tool-go" onClick={() => onNavigate(action.to)}>
              <span>{action.cta || '去查看'}</span>
              <ArrowUpRight size={13} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** shadcn/ui AI Elements · Confirmation（人工确认审批卡） */
export function AiConfirmationCard({
  title,
  statusLabel,
  rows,
  extra,
  state,
  onApprove,
  onReject,
  approveText = '确认提交',
  rejectText = '先不报',
}: {
  title: string;
  statusLabel?: string;
  rows: { label: string; value: ReactNode }[];
  extra?: ReactNode;
  state: 'ask' | 'sending' | 'sent' | 'cancelled';
  onApprove: () => void;
  onReject: () => void;
  approveText?: string;
  rejectText?: string;
}) {
  return (
    <div className="aie-confirm">
      <div className="aie-confirm-head">
        <ShieldAlert size={15} strokeWidth={2} />
        <span>{title}</span>
        {statusLabel && <small>{statusLabel}</small>}
      </div>
      <div className="aie-confirm-body">
        <dl className="aie-confirm-dl">
          {rows.map((row) => (
            <div key={row.label} style={{ display: 'contents' }}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        {extra}
      </div>
      {state === 'sent' ? (
        <div className="aie-confirm-done is-ok">
          <CheckCircle2 size={15} strokeWidth={2.2} />
          已批准并提交至物业
        </div>
      ) : state === 'cancelled' ? (
        <div className="aie-confirm-done is-cancel">
          <XCircle size={15} strokeWidth={2} />
          已取消本次操作
        </div>
      ) : (
        <div className="aie-confirm-foot">
          <button type="button" className="aie-btn-outline" onClick={onReject} disabled={state === 'sending'}>
            {rejectText}
          </button>
          <button type="button" className="aie-btn-solid" onClick={onApprove} disabled={state === 'sending'}>
            {state === 'sending' ? '提交中…' : approveText}
          </button>
        </div>
      )}
    </div>
  );
}

/** shadcn/ui AI Elements · Sources（可折叠参考来源） */
export function AiSources({
  sources,
  onNavigate,
}: {
  sources: { label: string; tag: string; to: string }[];
  onNavigate: (to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;
  return (
    <div className="aie-sources">
      <button type="button" className="aie-sources-trigger" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <BookOpen size={12} strokeWidth={2} />
        <span>已参考 {sources.length} 个社区来源</span>
        <ChevronDown size={12} strokeWidth={2} className={`aie-reasoning-chev${open ? ' is-open' : ''}`} />
      </button>
      <div className={`aie-collapse${open ? ' is-open' : ''}`}>
        <div className="aie-collapse-in">
          <div className="aie-sources-list">
            {sources.map((s) => (
              <button key={s.label} type="button" className="aie-source-item" onClick={() => onNavigate(s.to)}>
                <ArrowUpRight size={13} strokeWidth={2} />
                <span>{s.label}</span>
                <small>{s.tag}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** shadcn/ui AI Elements · MessageActions */
export function AiMessageActions({
  text,
  liked,
  onToggleLike,
  onBad,
  onShare,
  onRetry,
  onCopied,
}: {
  text: string;
  liked: boolean;
  onToggleLike: () => void;
  onBad: () => void;
  onShare: () => void;
  onRetry?: () => void;
  onCopied: (ok: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard?.writeText(text.replaceAll('**', '')).then(
      () => {
        setCopied(true);
        onCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      },
      () => onCopied(false),
    );
  };
  return (
    <div className="aie-msg-actions">
      <button type="button" className={`aie-act-btn${copied ? ' is-on' : ''}`} aria-label="复制" onClick={handleCopy}>
        {copied ? <Check size={15} strokeWidth={2.2} /> : <Copy size={15} strokeWidth={1.9} />}
      </button>
      <button
        type="button"
        className={`aie-act-btn${liked ? ' is-on' : ''}`}
        aria-label="有帮助"
        onClick={onToggleLike}
      >
        <ThumbsUp size={15} strokeWidth={1.9} fill={liked ? 'currentColor' : 'none'} />
      </button>
      <button type="button" className="aie-act-btn" aria-label="回答不对" onClick={onBad}>
        <ThumbsDown size={15} strokeWidth={1.9} />
      </button>
      <button type="button" className="aie-act-btn" aria-label="分享" onClick={onShare}>
        <Share size={15} strokeWidth={1.9} />
      </button>
      {onRetry && (
        <button type="button" className="aie-act-btn" aria-label="重新生成" onClick={onRetry}>
          <RotateCcw size={15} strokeWidth={1.9} />
        </button>
      )}
    </div>
  );
}
