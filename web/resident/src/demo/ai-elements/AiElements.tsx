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

/** shadcn/ui AI Elements · Reasoning + ChainOfThought（真实流式思考内容 + 实时计时 + 真实工具步骤） */
export function AiReasoning({
  streaming,
  seconds,
  reasoningText,
  steps,
}: {
  streaming: boolean;
  seconds: number;
  reasoningText?: string;
  steps?: { label: string; done: boolean }[];
}) {
  const [open, setOpen] = useState(streaming);
  const [liveSec, setLiveSec] = useState(seconds);

  useEffect(() => {
    if (!streaming) {
      setLiveSec(seconds);
      const t = window.setTimeout(() => setOpen(false), 360);
      return () => window.clearTimeout(t);
    }
    setOpen(true);
    const t0 = performance.now();
    const timer = window.setInterval(() => {
      setLiveSec(Math.max(1, Math.floor((performance.now() - t0) / 1000)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [streaming, seconds]);

  const hasDetails = Boolean(reasoningText?.trim()) || Boolean(steps?.length);
  const displaySec = streaming ? liveSec : Math.max(1, seconds);

  return (
    <div className="aie-reasoning">
      <button
        type="button"
        className={`aie-reasoning-trigger${streaming ? ' is-streaming' : ''}`}
        aria-expanded={open}
        disabled={!hasDetails && !streaming}
        onClick={() => hasDetails && setOpen((v) => !v)}
      >
        <Brain size={14} strokeWidth={2} />
        <span>
          {streaming ? (displaySec > 0 ? `正在思考 ${displaySec}s…` : '正在思考…') : `已思考 ${displaySec} 秒`}
        </span>
        {hasDetails && (
          <ChevronDown size={13} strokeWidth={2} className={`aie-reasoning-chev${open ? ' is-open' : ''}`} />
        )}
      </button>
      {hasDetails && (
        <div className={`aie-collapse${open ? ' is-open' : ''}`}>
          <div className="aie-collapse-in">
            <div className="aie-reasoning-body">
              {reasoningText?.trim() && <div className="aie-reasoning-stream">{reasoningText}</div>}
              {steps && steps.length > 0 && (
                <div className="aie-cot-list">
                  {steps.map((step, idx) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: 实时工具步骤按执行顺序追加
                      key={`${idx}-${step.label}`}
                      className={`aie-cot-step ${step.done ? 'is-done' : 'is-active'}`}
                    >
                      <i className="aie-cot-dot" aria-hidden="true" />
                      <span>{step.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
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

/** 解析单元格里的状态词为语义胶囊 */
function detectStatusTone(raw: string): 'ok' | 'info' | 'warn' | 'bad' | null {
  const clean = raw.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '').trim();
  if (!clean || clean.length > 8) return null;
  if (/^(已完成|已完结|已办结|已缴|已付款|已服|正常|通过)$/.test(clean)) return 'ok';
  if (/^(处理中|已派单|进行中|派单中|已受理|跟进中)$/.test(clean)) return 'info';
  if (/^(待派单|待处理|待安排|待缴|待付款|待服|未完结|待审核)$/.test(clean)) return 'warn';
  if (/^(异常|逾期|特急|紧急|偏高|偏低|已取消|失败)$/.test(clean)) return 'bad';
  return null;
}

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null = re.exec(text);
  let k = 0;
  while (m !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    k += 1;
    if (tok.startsWith('**') && tok.endsWith('**')) {
      out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      out.push(
        <code key={k} className="aie-inline-code">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (lm && /^(https?:\/\/|\/)/.test(lm[2])) {
        out.push(
          <a
            key={k}
            className="aie-link"
            href={lm[2]}
            target={lm[2].startsWith('http') ? '_blank' : undefined}
            rel="noreferrer"
          >
            {lm[1]}
          </a>,
        );
      } else {
        out.push(tok);
      }
    }
    last = m.index + tok.length;
    m = re.exec(text);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

const TABLE_SEP_RE = /^\|?[\s:-]+\|[\s|:-]+$/;

/** shadcn/ui AI Elements · MessageResponse（完整 GFM Markdown：精装圆角表格 + 状态胶囊 + 标题/列表/引用/代码块） */
export function AiMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. 围栏代码块 ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      key += 1;
      nodes.push(
        <div key={key} className="aie-code-block">
          {lang && <div className="aie-code-head">{lang}</div>}
          <pre>
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // 2. GFM 表格（表头行 + 分隔行 + 数据行）
    if (trimmed.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1].trim())) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowTrim = lines[i].trim();
        if (!rowTrim?.includes('|')) break;
        if (TABLE_SEP_RE.test(rowTrim)) {
          i += 1;
          continue;
        }
        bodyRows.push(splitTableRow(rowTrim));
        i += 1;
      }
      key += 1;
      nodes.push(
        <div key={key} className="aie-table-card">
          <div className="aie-table-scroll">
            <table className="aie-table">
              <thead>
                <tr>
                  {headers.map((h, hi) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 表格列头按顺序渲染
                    <th key={hi}>{renderInline(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, ri) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 表格数据行按顺序渲染
                  <tr key={ri}>
                    {headers.map((_, ci) => {
                      const cell = row[ci] ?? '';
                      const tone = detectStatusTone(cell);
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: 表格单元格按列序渲染
                        <td key={ci}>
                          {tone ? <span className={`aie-pill is-${tone}`}>{cell}</span> : renderInline(cell)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>,
      );
      continue;
    }

    // 3. 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      key += 1;
      nodes.push(<hr key={key} className="aie-hr" />);
      i += 1;
      continue;
    }

    // 4. 标题 # ~ ####
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      key += 1;
      nodes.push(
        <div key={key} className={`aie-h aie-h${level}`}>
          {renderInline(headingMatch[2])}
        </div>,
      );
      i += 1;
      continue;
    }

    // 5. 引用块 >
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      key += 1;
      nodes.push(
        <blockquote key={key} className="aie-quote">
          {quoteLines.map((ql, qi) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 引用块按行渲染
            <p key={qi}>{renderInline(ql)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // 6. 有序列表 1. / 2. / 3.
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      key += 1;
      nodes.push(
        <ol key={key} className="aie-ol">
          {listItems.map((it, li) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 列表项按顺序渲染
            <li key={li}>{renderInline(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // 7. 无序列表 - / * / •
    if (/^[-*•]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      key += 1;
      nodes.push(
        <ul key={key} className="aie-ul">
          {listItems.map((it, li) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 列表项按顺序渲染
            <li key={li}>{renderInline(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // 8. 普通段落（合并相邻普通行，遇到表格/列表/标题立即断开）
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const nextTrim = lines[i].trim();
      if (
        !nextTrim ||
        nextTrim.startsWith('```') ||
        nextTrim.startsWith('#') ||
        nextTrim.startsWith('>') ||
        /^[-*•]\s+/.test(nextTrim) ||
        /^\d+\.\s+/.test(nextTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        (nextTrim.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1].trim()))
      ) {
        break;
      }
      paraLines.push(nextTrim);
      i += 1;
    }
    key += 1;
    nodes.push(
      <p key={key} className="aie-p">
        {paraLines.map((pl, pi) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 段落换行按顺序渲染
          <span key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl)}
          </span>
        ))}
      </p>,
    );
  }

  return <div className="aie-md">{nodes}</div>;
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
