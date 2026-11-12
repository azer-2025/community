import {
  ChevronRight,
  HandHeart,
  HandHelping,
  type LucideIcon,
  MessageCircle,
  MessageCircleQuestion,
  PackageCheck,
  SearchCheck,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState } from '../../../components';
import { ago, type Card, listPosts, type Meta } from '../api';
import { Avatar, useEndReached, usePaged } from '../ui';

const ROOT = '/s/community';

/** 需求分类的图标和颜色（分类名称以后端 rules/community.py 的 HELP_KINDS 为准，这里只管长相） */
const KIND_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  borrow: { icon: HandHelping, color: '#ff7a45' },
  hand: { icon: HandHeart, color: '#20a35a' },
  ask: { icon: MessageCircleQuestion, color: '#3370ff' },
  lost: { icon: SearchCheck, color: '#9b51e0' },
  pickup: { icon: PackageCheck, color: '#14a3a3' },
  other: { icon: Sparkles, color: '#7a8699' },
};
const kindLook = (k: string) => KIND_LOOK[k] ?? KIND_LOOK.other;

/**
 * 需求（原来的求助，D-124）：邻居发的要办的事，邻居、主理人谁都能接。默认只看待接单的，可按分类筛。
 * 标题、分段和分类条吸在顶上（毛玻璃底），翻到哪儿都能切。
 */
export function Needs({ meta }: { meta: Meta }) {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const nav = useNavigate();
  const { items, next, error, first, more } = usePaged(
    (before) => listPosts({ kind: 'help', status, help_kind: kind, before }),
    `${status}:${kind}`,
  );
  const end = useEndReached(more, next !== null);
  const kinds: [string, string][] = [['', '全部'], ...(Object.entries(meta.help_kinds) as [string, string][])];
  return (
    <>
      <div className="op-needs-head">
        <div className="op-needs-title">
          <div>
            <h2>需求广场</h2>
            <p>邻居发的事，主理人和邻居都能接</p>
          </div>
          <div className="op-seg" role="tablist">
            {[
              ['open', '待接单'],
              ['', '全部'],
            ].map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={status === k}
                className={status === k ? 'on' : ''}
                onClick={() => setStatus(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="op-kinds">
          {kinds.map(([k, label]) => {
            const look = k ? kindLook(k) : null;
            return (
              <button
                key={k}
                className={kind === k ? 'on' : ''}
                aria-pressed={kind === k}
                style={{ '--c': look?.color ?? '#1d1d1f' } as CSSProperties}
                onClick={() => setKind(k)}
              >
                {look && <look.icon size={14} strokeWidth={2.2} />}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {error && !items && <ErrorState message={error} onRetry={first} />}
      <div className="op-needs">
        {!items && !error && [0, 1, 2].map((i) => <i key={i} className="sk op-need-sk" />)}
        {items?.length === 0 && (
          <div className="op-needs-empty">
            <HandHeart size={30} strokeWidth={1.6} />
            <p>{status === 'open' ? '现在没有等人接的需求' : '还没有需求'}</p>
            <small>有事要办？点右下角「发需求」</small>
          </div>
        )}
        {items?.map((c, i) => (
          <NeedCard key={c.id} c={c} i={i} onOpen={() => nav(`${ROOT}/post/${c.id}`)} />
        ))}
      </div>
      <div ref={end} className="cm-end">
        {items && items.length > 0 && (next === null ? '没有更多了' : '加载中…')}
      </div>
    </>
  );
}

const STATUS_CLASS: Record<string, string> = { open: 'open', taken: 'taken', solved: 'solved', closed: 'closed' };

function NeedCard({ c, i, onOpen }: { c: Card; i: number; onOpen: () => void }) {
  const { icon: Icon, color } = kindLook(c.help_kind);
  const open = c.status === 'open';
  return (
    <button
      type="button"
      className="op-need"
      style={{ '--c': color, '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-need-top">
        <span className="op-need-kind">
          <Icon size={15} strokeWidth={2.2} />
          {c.help_kind_name}
        </span>
        <span className={`op-need-st ${STATUS_CLASS[c.status] ?? ''}`}>
          {open && <i />}
          {c.status_name}
        </span>
      </div>
      <div className="op-need-main">
        <div>
          <h3>{c.title}</h3>
          {c.excerpt && <p>{c.excerpt}</p>}
        </div>
        {c.cover && <img src={c.cover.url} alt="" loading="lazy" />}
      </div>
      <div className="op-need-foot">
        <Avatar person={c.author} size={22} />
        <span className="op-need-who">
          {c.author.nickname}
          <em>
            {c.author.where} · {ago(c.created_at)}
          </em>
        </span>
        {c.comments > 0 && (
          <span className="op-need-c">
            <MessageCircle size={13} />
            {c.comments}
          </span>
        )}
        {open && (
          <span className="op-need-go">
            去接单
            <ChevronRight size={14} strokeWidth={2.4} />
          </span>
        )}
      </div>
    </button>
  );
}
