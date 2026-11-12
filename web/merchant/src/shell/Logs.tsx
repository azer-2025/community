import { History } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getLogs, type LogItem, type LogPage } from '../api/merchant';
import { SubPage } from './Layout';
import { TONE, tone } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const GROUP_TONE: Record<string, string> = {
  订单: TONE.blue,
  商品与券: TONE.orange,
  经营数据: TONE.green,
  门店与店员: TONE.teal,
  内容与社区: TONE.purple,
};
/** 「11月12日 周四」；今天、昨天单说 */
function dayLabel(d: Date): string {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]}`;
}
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * 操作日志（D-221，docs/rules/merchant.md「操作日志」）：店长店员在商户端改了什么、发了什么，谁、什么时候、对哪个对象。
 * 只有店长看，最近 90 天，按分组、按人筛；日志不能改、不能删。
 */
export function Logs({ back }: { back: () => void }) {
  const [group, setGroup] = useState('');
  const [who, setWho] = useState(0);
  const [page, setPage] = useState<LogPage | null>(null);
  const [items, setItems] = useState<LogItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setItems(null);
    setError('');
    getLogs({ group, user_id: who }).then(
      (p) => {
        setPage(p);
        setItems(p.items);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, [group, who]);
  const more = () => {
    if (!page?.next) return;
    setBusy(true);
    getLogs({ group, user_id: who, before: page.next })
      .then(
        (p) => {
          setPage(p);
          setItems((list) => [...(list ?? []), ...p.items]);
        },
        (e: unknown) => setError(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const days: [string, LogItem[]][] = [];
  for (const x of items ?? []) {
    const label = dayLabel(new Date(x.created_at));
    const last = days.at(-1);
    if (last && last[0] === label) last[1].push(x);
    else days.push([label, [x]]);
  }

  return (
    <SubPage title="操作日志" back={back}>
      <p className="mc-cp-tip">
        店长、店员在商户端改数据、发内容都记在这里，最近 {page?.days ?? 90} 天的。AI
        店长写的草稿不记，确认发出时记在确认的人名下。
      </p>
      {page && (
        <>
          <div className="dm-chips mc-stores">
            {['', ...page.groups].map((g) => (
              <button key={g || 'all'} className={`dm-chip${group === g ? ' on' : ''}`} onClick={() => setGroup(g)}>
                {g || '全部'}
              </button>
            ))}
          </div>
          {page.people.length > 1 && (
            <div className="dm-chips mc-stores mc-log-people">
              {[{ id: 0, name: '所有人', role: '' }, ...page.people].map((p) => (
                <button key={p.id} className={`dm-chip${who === p.id ? ' on' : ''}`} onClick={() => setWho(p.id)}>
                  {p.name}
                  {p.role === '店长' && p.name !== '店长' && <small>店长</small>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!items && !error && <i className="sk mc-score-sk" />}
      {items?.length === 0 && <div className="dm-empty">这段时间没有记录</div>}
      {days.map(([label, rows]) => (
        <section key={label}>
          <div className="dm-sec">
            <b>{label}</b>
            <span>{rows.length} 条</span>
          </div>
          <div className="dm-group">
            {rows.map((x) => (
              <div key={x.id} className="mc-log">
                <span className="dm-tile dm-c" style={tone(GROUP_TONE[x.group] ?? TONE.gray)}>
                  <History size={16} />
                </span>
                <span className="mc-log-tx">
                  <b>
                    {x.action_name}
                    {x.target && <em>{x.target}</em>}
                  </b>
                  {x.detail && <small>{x.detail}</small>}
                  <small className="mc-log-m">
                    {hm(new Date(x.created_at))} · {x.who}
                    {x.store && ` · ${x.store}`}
                  </small>
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {page?.next && (
        <button className="dm-btn dm-btn-l mc-cmore" disabled={busy} onClick={more}>
          {busy ? '正在读…' : '再看 50 条'}
        </button>
      )}
    </SubPage>
  );
}
