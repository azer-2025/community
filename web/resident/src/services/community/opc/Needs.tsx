import {
  ChevronRight,
  ClipboardCheck,
  HandHeart,
  HandHelping,
  type LucideIcon,
  MessageCircle,
  PackageCheck,
  SearchCheck,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText } from '../../../components';
import { ago, type Card, listPosts, type Meta } from '../api';
import { listStudios, type Studio } from '../opc-api';
import { Avatar, coverRatio, useEndReached, usePaged } from '../ui';
import { lookOf } from './look';
import { OPC } from './Pane';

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
 * 社区页的「找人帮忙」一栏（需求广场，D-140）：顶上一张白卡按分类直接发需求（借东西、寻物、代收代取、办事……），
 * 再下面「附近能人」：本小区开了主页的手艺人，点了进他的主页私信；然后是邻居发的需求，邻居、手艺人谁都能接。
 * 点进去「我来接」开私信，发需求的人选人、确认解决或关掉（帖子详情页）。
 */
export function HelpPane({ meta, onAllPros }: { meta: Meta; onAllPros: () => void }) {
  const nav = useNavigate();
  return (
    <>
      <section className="op-ask">
        <header>
          <h2>有事找邻居搭把手</h2>
          <span>
            <ShieldCheck size={13} strokeWidth={2} />
            私信沟通，不露手机号
          </span>
        </header>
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
                  <Icon size={22} strokeWidth={1.8} />
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </section>
      <Pros onAll={onAllPros} />
      <Needs meta={meta} />
    </>
  );
}

/** 附近能人最多摆几位，多的点「全部」去「接单赚钱」看 */
const PROS_SHOWN = 6;

/**
 * 附近能人：本小区审核通过的手艺人（推荐的排前面，接口已排好），一行一位——头像、昵称、手艺和住哪，
 * 下面帮过几次和标签。点了进手艺人主页。一位都没有就不出这块。
 */
function Pros({ onAll }: { onAll: () => void }) {
  const nav = useNavigate();
  const [list, setList] = useState<Studio[]>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    listStudios().then(setList, (e: Error) => setError(e.message));
  };
  useEffect(load, []);
  if (list?.length === 0) return null;
  return (
    <section className="op-near">
      <header>
        <h2>附近能人</h2>
        {list && (
          <button type="button" onClick={onAll}>
            全部 {list.length} 位
            <ChevronRight size={14} strokeWidth={2.2} />
          </button>
        )}
      </header>
      {error && <ErrorState message={error} onRetry={load} />}
      {!list && !error && <ProRows />}
      {list?.slice(0, PROS_SHOWN).map((s) => {
        const { icon: Icon, color } = lookOf(s.field);
        const meta = [s.done > 0 ? `帮过 ${s.done} 次` : '新来的', ...s.tags.slice(0, 3)];
        return (
          <button
            key={s.id}
            type="button"
            className="op-near-row"
            style={{ '--c': color } as CSSProperties}
            onClick={() => nav(`${OPC}/studio/${s.id}`)}
          >
            <Avatar person={s.owner} size={44} />
            <span className="op-near-tx">
              <span className="op-near-name">
                <b>{s.owner.nickname}</b>
                <small>
                  <Icon size={12} strokeWidth={2.2} />
                  {s.field_name} · {s.owner.where}
                </small>
              </span>
              <span className="op-near-meta">{meta.join(' · ')}</span>
            </span>
            <ChevronRight size={16} strokeWidth={2} className="op-near-go" />
          </button>
        );
      })}
    </section>
  );
}

/** 附近能人几行的骨架：和 .op-near-row 同样的头像、两行字 */
function ProRows() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} className="op-near-row">
          <Sk w={44} h={44} />
          <span className="op-near-tx">
            <Sk w={i === 1 ? 150 : 180} h={15} />
            <Sk w={i === 2 ? 120 : 160} h={12} style={{ marginTop: 8 }} />
          </span>
        </div>
      ))}
    </>
  );
}

/** 需求广场的标题行：标题 + 「待接单 / 全部」分段 */
function NeedsTitle({ children }: { children: ReactNode }) {
  return (
    <div className="op-needs-title">
      <h2>需求广场</h2>
      {children}
    </div>
  );
}

/** 需求列表：默认只看待接单的，可按分类筛。分类条吸在顶上，翻到哪儿都能切。 */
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
      <NeedsTitle>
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
      </NeedsTitle>
      <div className="op-kinds">
        {kinds.map(([k, label]) => (
          <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>

      {error && !items && <ErrorState message={error} onRetry={first} />}
      <div className="op-needs">
        {!items && !error && <NeedCardsSkeleton />}
        {items?.length === 0 && (
          <div className="op-needs-empty">
            <span>
              <HandHeart size={26} strokeWidth={1.7} />
            </span>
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

/** 需求卡片：分类和时间一行、状态在右；标题、正文（有图放右边）；分隔线下发需求的人和「去接单」 */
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
          <Icon size={14} strokeWidth={2.2} />
          {c.help_kind_name}
        </span>
        <span className="op-need-time">{ago(c.created_at)}</span>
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
          <em>{c.author.where}</em>
        </span>
        {c.comments > 0 && (
          <span className="op-need-c">
            <MessageCircle size={14} />
            {c.comments}
          </span>
        )}
        {open && (
          <span className="op-need-go">
            去接单
            <ChevronRight size={15} strokeWidth={2.4} />
          </span>
        )}
      </div>
    </button>
  );
}

/** 需求卡片的骨架：和 NeedCard 同一个外框（.op-need）——分类、时间、状态一行，标题一行、正文两行，分隔线下头像昵称和「去接单」 */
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
            <Sk w={44} h={13} />
            <Sk w={40} h={12} />
            <Sk w={56} h={22} style={{ marginLeft: 'auto' }} />
          </div>
          <div className="op-need-main">
            <div>
              <SkText widths={[i === 1 ? '58%' : '76%']} size={17} />
              <SkText widths={['94%', i === 2 ? '40%' : '62%']} size={14} gap={8} style={{ marginTop: 8 }} />
            </div>
          </div>
          <div className="op-need-foot">
            <Sk w={22} h={22} />
            <span className="op-sk-col">
              <Sk w={i === 1 ? 120 : 146} h={13} />
            </span>
            <Sk w={56} h={15} />
          </div>
        </div>
      ))}
    </>
  );
}

/** 「找人帮忙」整栏的骨架（社区页的分类表还没回来时）：顶上分类卡（标题、五个图标格）+ 附近能人几行 + 需求广场标题行、分类条 + 需求卡片 */
export function HelpPaneSkeleton() {
  return (
    <Skeleton className="op-skel">
      <section className="op-ask">
        <header>
          <h2>有事找邻居搭把手</h2>
          <span>
            <ShieldCheck size={13} strokeWidth={2} />
            私信沟通，不露手机号
          </span>
        </header>
        <div className="op-ask-kinds">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="op-ask-sk">
              <Sk w={48} h={48} r={15} />
              <Sk w={40} h={12} />
            </span>
          ))}
        </div>
      </section>
      <section className="op-near">
        <header>
          <h2>附近能人</h2>
        </header>
        <ProRows />
      </section>
      <NeedsTitle>
        <Sk w={124} h={30} r={9} />
      </NeedsTitle>
      <div className="op-kinds">
        {[44, 62, 48, 74, 48, 48].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
          <Sk key={i} w={w} h={30} />
        ))}
      </div>
      <div className="op-needs">
        <NeedBlocks />
      </div>
    </Skeleton>
  );
}
