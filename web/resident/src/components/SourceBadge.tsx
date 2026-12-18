import { ArrowUpRight, Database, HardDrive, Link2, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { SourceKind, SourceMeta } from '../lib/link-bus';
import './source-badge.css';

function iconFor(kind: SourceKind) {
  const props = { size: 11, strokeWidth: 2.3, 'aria-hidden': true as const };
  if (kind === 'ai') return <Sparkles {...props} />;
  if (kind === 'link') return <Link2 {...props} />;
  if (kind === 'api') return <Database {...props} />;
  return <HardDrive {...props} />;
}

/** 统一数据来源徽章（AI 生成 / 跨服务联动 / 真实接口 / 本机保存）；带 `to` 时可点击跳回源页。 */
export function SourceBadge({ kind, label, to }: SourceMeta) {
  const text = kind === 'link' && !label.startsWith('来自') ? `来自 · ${label}` : label;
  const inner = (
    <>
      {iconFor(kind)}
      <span className="src-badge-tx">{text}</span>
      {to && <ArrowUpRight size={11} strokeWidth={2.4} aria-hidden="true" />}
    </>
  );
  if (to) {
    return (
      <Link className={`src-badge is-${kind}`} to={to}>
        {inner}
      </Link>
    );
  }
  return <span className={`src-badge is-${kind}`}>{inner}</span>;
}
