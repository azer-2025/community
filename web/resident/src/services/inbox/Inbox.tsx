import { CheckCheck, ChevronRight } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../components';
import { serviceEmoji } from '../../demo/ui';
import { SERVICES } from '../../services';
import { getInbox, type Message, markAllRead, markRead, PAGE_SIZE } from './api';

/** 不是居民端服务目录的功能（工单、通知、缴费……）发来的消息：显示的名字、颜色和 emoji */
const OTHER_BIZ: Record<string, { name: string; color: string; emoji: string }> = {
  tickets: { name: '报修', color: '#3370ff', emoji: '🔧' },
  notices: { name: '社区通知', color: '#3370ff', emoji: '📢' },
  bills: { name: '物业缴费', color: '#1f7a36', emoji: '🧾' },
  payments: { name: '支付', color: '#1f7a36', emoji: '💳' },
  sos: { name: '呼救', color: '#d70015', emoji: '🆘' },
  checkin: { name: '报平安', color: '#c76a00', emoji: '👋' },
};

function source(biz: string): { name: string; color: string; emoji: string } {
  const s = SERVICES.find((x) => x.dir === biz);
  if (s) return { name: s.name, color: s.color, emoji: serviceEmoji(biz) ?? OTHER_BIZ[biz]?.emoji ?? '🔔' };
  return OTHER_BIZ[biz] ?? { name: '社区', color: '#3370ff', emoji: '🔔' };
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** 分组标题：今天、昨天、11月8日、2025年12月31日 */
function dayLabel(d: Date, now: Date) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return '今天';
  if (dayKey(d) === dayKey(yesterday)) return '昨天';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 按天分组，消息本来就是新的在前 */
function byDay(items: Message[]) {
  const now = new Date();
  const groups: { key: string; label: string; items: Message[] }[] = [];
  for (const m of items) {
    const d = new Date(m.created_at);
    const key = dayKey(d);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(m);
    else groups.push({ key, label: dayLabel(d, now), items: [m] });
  }
  return groups;
}

/** 消息列表骨架：两天分组（今天 3 条、昨天 2 条），每条是彩色方图标 + 来源·时间 + 标题 + 两行正文，和真实列表同一套卡片与分隔线 */
function InboxSkeleton() {
  const day = (label: number, rows: number[][]) => (
    <section className="ib-day">
      <h3>
        <Sk w={label} h={13} />
      </h3>
      <ul className="ib-list">
        {rows.map(([t, b]) => (
          <li key={`${t}-${b}`}>
            <span className="ib-item">
              <Sk w={36} h={36} r={12} style={{ marginTop: 2 }} />
              <span className="ib-main">
                <span className="ib-meta">
                  <Sk w={56} h={13} />
                  <Sk w={36} h={13} />
                </span>
                <Sk w={`${t}%`} h={17} style={{ margin: '2px 0' }} />
                <SkText widths={[`${b}%`, `${b - 30}%`]} size={15} gap={7} />
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <Skeleton>
      {day(28, [
        [70, 92],
        [54, 80],
        [78, 66],
      ])}
      {day(28, [
        [62, 88],
        [46, 72],
      ])}
    </Skeleton>
  );
}

/**
 * 消息（D-119 站内信）：各服务发给我的通知，新的在前、按天分组。未读的标题加粗、左边小红点；
 * 点一条标已读，有链接的跳过去（站内路径用 navigate），没有链接的就地展开全文。滚到底自动加载更早的。
 */
export default function Inbox() {
  const navigate = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<Message[]>();
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState('');
  const [more, setMore] = useState<'idle' | 'loading' | 'end' | 'error'>('idle');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [clearing, setClearing] = useState(false);
  const [tick, setTick] = useState(0);
  const tail = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick 变了就重新拉（出错后点重试）
  useEffect(() => {
    let alive = true;
    setError('');
    getInbox().then(
      (p) => {
        if (!alive) return;
        setItems(p.items);
        setUnread(p.unread);
        setMore(p.items.length < PAGE_SIZE ? 'end' : 'idle');
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [tick]);

  const loadMore = useCallback(async () => {
    if (!items?.length || more === 'loading' || more === 'end') return;
    setMore('loading');
    try {
      const p = await getInbox(items[items.length - 1].id);
      setItems((old) => [...(old ?? []), ...p.items]);
      setUnread(p.unread);
      setMore(p.items.length < PAGE_SIZE ? 'end' : 'idle');
    } catch {
      setMore('error');
    }
  }, [items, more]);

  // 滚到底（离底部还有一屏的四分之一）就接着拿更早的
  useEffect(() => {
    const el = tail.current;
    if (!el || more !== 'idle') return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
      rootMargin: '0px 0px 200px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, more]);

  const setRead = (id: number) => {
    setItems((old) => old?.map((m) => (m.id === id ? { ...m, read: true } : m)));
    setUnread((n) => Math.max(n - 1, 0));
  };

  const tap = (m: Message) => {
    if (!m.read) {
      setRead(m.id);
      // 标已读失败不拦着居民往下看，但要说一声：下次打开还会显示未读
      markRead(m.id).catch((e: Error) => toast(`没标成已读：${e.message}`, 'err'));
    }
    if (m.link.startsWith('/')) navigate(m.link.replace(/^\/r(?=\/)/, ''));
    else if (/^https?:\/\//.test(m.link)) window.location.assign(m.link);
    else
      setOpen((old) => {
        const next = new Set(old);
        if (next.has(m.id)) next.delete(m.id);
        else next.add(m.id);
        return next;
      });
  };

  const readAll = async () => {
    setClearing(true);
    try {
      await markAllRead();
      setItems((old) => old?.map((m) => ({ ...m, read: true })));
      setUnread(0);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setClearing(false);
    }
  };

  const right =
    items && items.length > 0 ? (
      <button type="button" className="ib-all" onClick={readAll} disabled={!unread || clearing}>
        全部已读
      </button>
    ) : null;

  let index = 0; // 首屏逐条淡入的序号（只给前 12 条，往下加载的直接出现）
  return (
    <div className="r-page ib-page">
      <NavBar title={unread ? `消息（${unread}）` : '消息'} right={right} />
      <div className="r-scroll">
        {!items ? (
          error ? (
            <ErrorState message={error} onRetry={() => setTick((t) => t + 1)} />
          ) : (
            <InboxSkeleton />
          )
        ) : items.length === 0 ? (
          <div className="ib-empty">
            <Emoji e="🔔" size={36} tile={68} color="#3370ff" />
            <p>还没有消息</p>
            <small>报修进度、快递到了、冲印照片可以取了，都会发到这里</small>
          </div>
        ) : (
          <>
            {unread > 0 && (
              <p className="ib-summary">
                <CheckCheck size={15} strokeWidth={2} /> 有 {unread} 条没看过
              </p>
            )}
            {byDay(items).map((g) => (
              <section key={g.key} className="ib-day">
                <h3>{g.label}</h3>
                <ul className="ib-list">
                  {g.items.map((m) => {
                    const s = source(m.biz);
                    const d = new Date(m.created_at);
                    const i = index++;
                    const expanded = open.has(m.id);
                    const go = m.link !== '';
                    return (
                      <li key={m.id} style={{ '--i': Math.min(i, 12) } as CSSProperties}>
                        <button
                          type="button"
                          className={`ib-item${m.read ? '' : ' unread'}${expanded ? ' open' : ''}`}
                          onClick={() => tap(m)}
                          aria-expanded={go ? undefined : expanded}
                        >
                          <span className="ib-icon">
                            <Emoji e={s.emoji} size={20} tile={36} color={s.color} />
                            <i className="ib-dot" />
                            {!m.read && <span className="ib-sr">未读</span>}
                          </span>
                          <span className="ib-main">
                            <span className="ib-meta">
                              <span>{s.name}</span>
                              <time dateTime={m.created_at}>
                                {pad(d.getHours())}:{pad(d.getMinutes())}
                              </time>
                            </span>
                            <b className="ib-title">{m.title}</b>
                            {m.body && (
                              <span className="ib-body">
                                <span>{m.body}</span>
                              </span>
                            )}
                          </span>
                          {go && <ChevronRight className="ib-go" size={18} strokeWidth={2} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            <div ref={tail} className="ib-tail">
              {more === 'loading' && <span className="r-spinner" />}
              {more === 'end' && items.length > 6 && '没有更早的消息了'}
              {more === 'error' && (
                <button type="button" className="ib-retry" onClick={() => setMore('idle')}>
                  没加载出来，点这里再试
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
