import {
  ChevronRight,
  ClipboardCheck,
  HandHeart,
  HandHelping,
  type LucideIcon,
  MessageCircle,
  PackageCheck,
  SearchCheck,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText } from '../../../components';
import { ago, type Card, listPosts, type Meta } from '../api';
import { Avatar, coverRatio, useEndReached, usePaged } from '../ui';

const ROOT = '/s/community';

/** 需求分类的图标和颜色（分类名称以后端 rules/community.py 的 HELP_KINDS 为准，这里只管长相） */
const KIND_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  borrow: { icon: HandHelping, color: '#ff7a45' },
  lost: { icon: SearchCheck, color: '#9b51e0' },
  pickup: { icon: PackageCheck, color: '#14a3a3' },
  errand: { icon: ClipboardCheck, color: '#20a35a' },
  other: { icon: Sparkles, color: '#7a8699' },
};
export const kindLook = (k: string) => KIND_LOOK[k] ?? KIND_LOOK.other;

/**
 * 社区页的「找人帮忙」一栏（需求广场，D-140）：顶上按分类直接发需求（借东西、寻物、代收代取、办事……），
 * 下面是邻居发的需求，邻居、手艺人谁都能接。点进去「我来接」开私信，发需求的人选人、确认解决或关掉（帖子详情页）。
 */
export function HelpPane({ meta }: { meta: Meta }) {
  const nav = useNavigate();
  return (
    <>
      <section className="op-ask">
        <h2>有事找邻居搭把手</h2>
        <p>选一类直接发，邻居和社区手艺人看到会来接，私信里谈，不露手机号</p>
        <div className="op-ask-kinds">
          {(Object.entries(meta.help_kinds) as [string, string][]).map(([k, label], i) => {
            const { icon: Icon, color } = kindLook(k);
            return (
              <button
                key={k}
                type="button"
                style={{ '--c': color, '--i': i } as CSSProperties}
                onClick={() => nav(`${ROOT}/new?kind=help&help_kind=${k}`)}
              >
                <span>
                  <Icon size={21} strokeWidth={1.9} />
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </section>
      <Needs meta={meta} />
    </>
  );
}

/** 需求列表：默认只看待接单的，可按分类筛。标题、分段和分类条吸在顶上，翻到哪儿都能切。 */
function Needs({ meta }: { meta: Meta }) {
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
            <p>邻居发的事，谁有空谁来接</p>
          </div>
          <div className="op-seg" role="tablist" style={{ '--at': status === 'open' ? 0 : 1 } as CSSProperties}>
            <i className="op-seg-thumb" aria-hidden />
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
        {!items && !error && <NeedCardsSkeleton />}
        {items?.length === 0 && (
          <div className="op-needs-empty">
            <HandHeart size={30} strokeWidth={1.6} />
            <p>{status === 'open' ? '现在没有等人接的需求' : '还没有需求'}</p>
            <small>有事要办？点右下角「发需求」</small>
          </div>
        )}
        {items?.map((c, i) => (
          <NeedCard
            key={c.id}
            c={c}
            i={i}
            onOpen={() => nav(`${ROOT}/post/${c.id}`, { state: { kind: 'help', ratio: c.cover ? coverRatio(c) : 0 } })}
          />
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

/** 需求卡片的骨架：和 NeedCard 同一个外框（.op-need）——分类胶囊 + 状态胶囊、两行标题一行正文、分隔线下头像昵称和「去接单」 */
function NeedCardsSkeleton() {
  return (
    <Skeleton className="op-skel op-sk-stack">
      <NeedBlocks />
    </Skeleton>
  );
}

function NeedBlocks() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} className="op-need">
          <div className="op-need-top">
            <Sk w={64} h={26} />
            <Sk w={58} h={24} />
          </div>
          <div className="op-need-main">
            <div>
              <SkText widths={[i === 1 ? '58%' : '76%']} size={18} />
              <SkText widths={['94%', i === 2 ? '40%' : '62%']} size={13} gap={9} style={{ marginTop: 10 }} />
            </div>
          </div>
          <div className="op-need-foot">
            <Sk w={22} h={22} />
            <span className="op-sk-col">
              <Sk w={i === 1 ? 140 : 168} h={12} />
            </span>
            <Sk w={72} h={30} />
          </div>
        </div>
      ))}
    </>
  );
}

/** 「找人帮忙」整栏的骨架（社区页的分类表还没回来时）：顶上分类卡（标题、说明、五个图标格）+ 需求广场标题条 + 需求卡片 */
export function HelpPaneSkeleton() {
  return (
    <Skeleton className="op-skel">
      <section className="op-ask">
        <h2>有事找邻居搭把手</h2>
        <p>选一类直接发，邻居和社区手艺人看到会来接，私信里谈，不露手机号</p>
        <div className="op-ask-kinds sk-kinds">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i}>
              <Sk w={50} h={50} r={16} />
              <Sk w={40} h={13} />
            </span>
          ))}
        </div>
      </section>
      <div className="op-needs-head">
        <div className="op-needs-title">
          <div>
            <h2>需求广场</h2>
            <p>邻居发的事，谁有空谁来接</p>
          </div>
          <Sk w={130} h={34} />
        </div>
        <div className="op-kinds">
          {[52, 82, 68, 92, 68].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
            <Sk key={i} w={w} h={32} />
          ))}
        </div>
      </div>
      <div className="op-needs">
        <NeedBlocks />
      </div>
    </Skeleton>
  );
}
