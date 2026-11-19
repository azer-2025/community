import { ChevronRight, MessageCircle, ShieldCheck } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, Sk, Skeleton, SkText } from '../../../components';
import { ago, type Card, listPosts, type Meta } from '../api';
import { getOpcMeta, listStudios, type MyStudio, type Studio } from '../opc-api';
import { Avatar, coverRatio, useEndReached, usePaged } from '../ui';
import { lookOf, StudioMark } from './look';
import { OPC } from './Pane';

const ROOT = '/s/community';

/** 需求分类的 emoji 和颜色（分类名称以后端 rules/community.py 的 HELP_KINDS 为准，这里只管长相） */
const KIND_LOOK: Record<string, { emoji: string; color: string }> = {
  borrow: { emoji: '🧰', color: '#ff7a45' },
  lost: { emoji: '🔍', color: '#9b51e0' },
  pickup: { emoji: '📦', color: '#14a3a3' },
  errand: { emoji: '🏃', color: '#20a35a' },
  other: { emoji: '✨', color: '#7a8699' },
};
export const kindLook = (k: string) => KIND_LOOK[k] ?? KIND_LOOK.other;

/**
 * 社区页的「找人帮忙」一栏（需求广场，D-140）：顶上暖色头卡，按分类点一下直接发需求（借东西、寻物、代收代取、办事……）；
 * 再下面「附近能人」：本小区开了主页的手艺人，横着滑的小卡片，点了进他的主页私信；然后是邻居发的需求，邻居、手艺人谁都能接。
 * 点进去「我来接」开私信，发需求的人选人、确认解决或关掉（帖子详情页）。
 */
export function HelpPane({ meta, onAllPros }: { meta: Meta; onAllPros: () => void }) {
  const nav = useNavigate();
  return (
    <>
      <AskHero>
        {(Object.entries(meta.help_kinds) as [string, string][]).map(([k, label], i) => {
          const { emoji, color } = kindLook(k);
          return (
            <button
              key={k}
              type="button"
              style={{ '--c': color, '--i': i } as CSSProperties}
              onClick={() => nav(`${ROOT}/new?kind=help&help_kind=${k}`)}
            >
              <Emoji e={emoji} size={26} tile={50} color="#fff" />
              {label}
            </button>
          );
        })}
      </AskHero>
      <Pros onAll={onAllPros} />
      <Needs meta={meta} />
    </>
  );
}

/** 顶上暖色头卡：标题、一句话（私信沟通不露手机号）、右上角 🤝；下面一排白方块分类，点了直接发这一类的需求 */
function AskHero({ children }: { children: ReactNode }) {
  return (
    <section className="op-hp-hero">
      <Emoji e="🤝" size={34} tile={62} color="#fff" className="op-hp-art" />
      <h2>有事找邻居搭把手</h2>
      <p>
        <ShieldCheck size={13} strokeWidth={2.2} />
        私信沟通，不露手机号
      </p>
      <div className="op-hp-kinds">{children}</div>
    </section>
  );
}

/** 附近能人最多摆几位，多的点「全部」去「接单赚钱」看 */
const PROS_SHOWN = 8;

/**
 * 附近能人：本小区审核通过的手艺人（推荐的排前面，接口已排好），横着滑的小卡片——本人照片或分类色方块里放手艺 emoji，
 * 昵称、手艺（分类色）、帮过几次。最前面一张「我也是能人 · 上传我的信息」（开过主页的是「编辑我的主页」和审核状态，D-149），
 * 最后一张「全部 N 位」去「接单赚钱」。点了进手艺人主页。一位能人都没有也显示，只剩「我也是能人」那张。
 */
function Pros({ onAll }: { onAll: () => void }) {
  const nav = useNavigate();
  const [list, setList] = useState<Studio[]>();
  const [mine, setMine] = useState<MyStudio | null>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    listStudios().then(setList, (e: Error) => setError(e.message));
    getOpcMeta().then(
      (m) => setMine(m.mine),
      () => setMine(null), // 拿不到我的主页就按没开过显示，点进去表单页会再拉一次、报错
    );
  };
  useEffect(load, []);
  return (
    <>
      <div className="op-sec-h op-hp-h">
        <h2>人人都是OPC</h2>
        {list && (
          <button type="button" onClick={onAll}>
            全部 {list.length} 位
            <ChevronRight size={14} strokeWidth={2.2} />
          </button>
        )}
      </div>
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-pros">
        {!list && !error && <ProCards />}
        {list && mine !== undefined && <JoinCard mine={mine} onOpen={() => nav(`${OPC}/join`)} />}
        {list?.slice(0, PROS_SHOWN).map((s, i) => {
          const { color } = lookOf(s.field);
          return (
            <button
              key={s.id}
              type="button"
              className="op-pc"
              style={{ '--c': color, '--i': i + 1 } as CSSProperties}
              onClick={() => nav(`${OPC}/studio/${s.id}`)}
            >
              <StudioMark field={s.field} size={56} photo={s.avatar?.thumb} />
              <b>{s.owner.nickname}</b>
              <em>{s.field_name}</em>
              <small>{s.done > 0 ? `帮过 ${s.done} 次` : '新来的'}</small>
            </button>
          );
        })}
        {list && list.length > PROS_SHOWN && (
          <button type="button" className="op-pc op-pc-all" onClick={onAll}>
            <Emoji e="👥" size={24} tile={52} color="#ff8a3d" />
            <b>全部 {list.length} 位</b>
            <small>去「接单赚钱」看</small>
          </button>
        )}
      </div>
    </>
  );
}

/** 「我也是能人」卡：没开过主页是暖色虚线卡「上传我的信息」；开过的显示自己的头像和「编辑我的主页」、审核状态 */
function JoinCard({ mine, onOpen }: { mine: MyStudio | null; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={`op-pc op-pc-join${mine ? ` st-${mine.status}` : ''}`}
      style={{ '--c': '#ff7a45', '--i': 0 } as CSSProperties}
      onClick={onOpen}
    >
      {mine ? (
        <StudioMark field={mine.field} size={56} photo={mine.avatar?.thumb} />
      ) : (
        <Emoji e="🙋" size={28} tile={56} color="#fff" />
      )}
      <b>{mine ? '编辑我的主页' : '我也是能人'}</b>
      <em>{mine ? mine.status_name : '上传我的信息'}</em>
      <small>{mine ? (mine.status === 'rejected' ? '看原因去改' : '照片、作品随时改') : '免费，社区审核'}</small>
    </button>
  );
}

/** 附近能人小卡片的骨架：同一个外框（.op-pc）——手艺 emoji 方块、名字、手艺、帮过几次 */
function ProCards() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="op-pc">
          <Sk w={56} h={56} r={18} />
          <Sk w={i === 1 ? 44 : 56} h={14} style={{ marginTop: 10 }} />
          <Sk w={50} h={18} r={9} style={{ marginTop: 6 }} />
          <Sk w={44} h={11} style={{ marginTop: 6 }} />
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
            {k && <Emoji e={kindLook(k).emoji} size={15} />}
            {label}
          </button>
        ))}
      </div>

      {error && !items && <ErrorState message={error} onRetry={first} />}
      <div className="op-needs">
        {!items && !error && <NeedCardsSkeleton />}
        {items?.length === 0 && (
          <div className="op-needs-empty">
            <Emoji e="🤝" size={30} tile={56} color="#ff7a45" />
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

/** 需求卡片：左边分类 emoji 方块，右边标题、分类和时间、状态；正文（有图放右边）；分隔线下发需求的人、留言数和橙色「去接单」（和右下角「发需求」同一个颜色） */
function NeedCard({ c, i, onOpen }: { c: Card; i: number; onOpen: () => void }) {
  const { emoji, color } = kindLook(c.help_kind);
  const open = c.status === 'open';
  return (
    <button
      type="button"
      className={`op-need${open ? '' : ' done'}`}
      style={{ '--c': color, '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-need-head">
        <Emoji e={emoji} size={22} tile={42} color={color} />
        <div>
          <h3>{c.title}</h3>
          <span className="op-need-sub">
            {c.help_kind_name} · {ago(c.created_at)}
          </span>
        </div>
        <span className={`op-need-st ${STATUS_CLASS[c.status] ?? ''}`}>
          {open && <i />}
          {c.status_name}
        </span>
      </div>
      {(c.excerpt || c.cover) && (
        <div className="op-need-main">
          {c.excerpt && <p>{c.excerpt}</p>}
          {c.cover && <img src={c.cover.url} alt="" loading="lazy" />}
        </div>
      )}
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
            <ChevronRight size={14} strokeWidth={2.4} />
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
          <div className="op-need-head">
            <Sk w={42} h={42} r={13} />
            <div>
              <SkText widths={[i === 1 ? '58%' : '76%']} size={16} />
              <Sk w={80} h={12} style={{ marginTop: 7 }} />
            </div>
            <Sk w={56} h={22} r={11} />
          </div>
          <div className="op-need-main">
            <SkText widths={['94%', i === 2 ? '40%' : '62%']} size={14} gap={8} />
          </div>
          <div className="op-need-foot">
            <Sk w={22} h={22} />
            <span className="op-sk-col">
              <Sk w={i === 1 ? 120 : 146} h={13} />
            </span>
            <Sk w={72} h={28} r={14} />
          </div>
        </div>
      ))}
    </>
  );
}

/** 「找人帮忙」整栏的骨架（社区页的分类表还没回来时）：暖色头卡（标题、五个白方块）+ 附近能人小卡片 + 需求广场标题行、分类条 + 需求卡片 */
export function HelpPaneSkeleton() {
  return (
    <Skeleton className="op-skel">
      <AskHero>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="op-hp-sk">
            <Sk w={50} h={50} r={16} style={{ background: 'rgba(255,255,255,0.75)' }} />
            <Sk w={40} h={12} style={{ background: 'rgba(255,255,255,0.75)' }} />
          </span>
        ))}
      </AskHero>
      <div className="op-sec-h op-hp-h">
        <h2>人人都是OPC</h2>
      </div>
      <div className="op-pros">
        <ProCards />
      </div>
      <NeedsTitle>
        <Sk w={124} h={30} r={9} />
      </NeedsTitle>
      <div className="op-kinds">
        {[44, 76, 62, 88, 62, 62].map((w, i) => (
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
