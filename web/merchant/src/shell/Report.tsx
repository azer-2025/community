import { ChevronLeft, ChevronRight, Copy, Flame, Lightbulb, Send } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getPushed, getReport, type Pushed, type Report as ReportData, type ReportKind, readPushed } from '../api/shop';
import { useShopLive } from '../api/shopLive';
import { fen } from './board';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const KINDS: { key: ReportKind; label: string }[] = [
  { key: 'day', label: '日报' },
  { key: 'week', label: '周报' },
  { key: 'month', label: '月报' },
];

/** 北京时间的今天（2026-11-11）：报告按北京时间算，手机在别的时区也一样 */
export function cnToday(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

export function shiftDay(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 「多 12%」「少 5%」；没法比时「—」 */
export function pctText(v: number | null): string {
  if (v === null) return '—';
  if (v === 0) return '持平';
  return v > 0 ? `多 ${v}%` : `少 ${-v}%`;
}

const pctClass = (v: number | null) => (v === null || v === 0 ? '' : v > 0 ? ' up' : ' down');

/**
 * 经营报告（B3-53、B3-54、B5-49、B5-50）：日报、周报、月报，前后翻；多门店的店长可以看全部或某一家。
 * 数是周边好店的订单加上导入、手工录的收银数据（docs/rules/shop.md「经营报告」），每天 8 点推来的在最下面（B3-55）。
 * 店员只看得到自己门店的（B4-51）。
 */
export function Report({ back }: { back: () => void }) {
  const { me, owner } = useHome();
  const toast = useToast();
  const [kind, setKind] = useState<ReportKind>('day');
  const [day, setDay] = useState<string | undefined>(undefined);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    getReport(kind, day, storeId).then(
      (r) => live && setData(r),
      (e: unknown) => live && setError(e instanceof ApiError ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [kind, day, storeId]);
  useShopLive(() => {
    getReport(kind, day, storeId).then(setData, (e: unknown) =>
      setError(e instanceof ApiError ? e.message : String(e)),
    );
  });

  const today = cnToday();
  const go = (dir: -1 | 1) => {
    if (!data) return;
    setDay(dir < 0 ? shiftDay(data.start, -1) : shiftDay(data.end, 1));
  };
  const copy = () =>
    data &&
    navigator.clipboard?.writeText(data.text).then(
      () => toast('已复制，可以发给合伙人'),
      () => toast('这个浏览器不让复制'),
    );

  return (
    <SubPage title="经营报告" back={back}>
      <div className="dm-seg">
        {KINDS.map((k) => (
          <button
            key={k.key}
            className={kind === k.key ? 'on' : ''}
            onClick={() => {
              setKind(k.key);
              setDay(undefined);
            }}
          >
            {k.label}
          </button>
        ))}
      </div>
      {owner && me.merchant.store_list.length > 1 && (
        <StorePicker stores={me.merchant.store_list} value={storeId} onChange={setStoreId} />
      )}

      <div className="mc-rp-nav">
        <button aria-label="上一期" onClick={() => go(-1)} disabled={!data}>
          <ChevronLeft size={20} />
        </button>
        <div>
          <b>{data ? `${data.label}${data.kind_name}` : '　'}</b>
          <small>{data ? (data.start === data.end ? data.start : `${data.start} 至 ${data.end}`) : '　'}</small>
        </div>
        <button aria-label="下一期" onClick={() => go(1)} disabled={!data || data.end >= today}>
          <ChevronRight size={20} />
        </button>
      </div>

      {error && <div className="dm-banner">报告没读出来：{error}</div>}
      {!data && !error && (
        <div className="mc-kpis">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className="sk mc-kpi" />
          ))}
        </div>
      )}
      {data && <Body data={data} />}

      {data && (
        <div className="mc-asks">
          <button className="dm-btn" onClick={copy}>
            <Copy size={16} />
            复制这份{data.kind_name}
          </button>
        </div>
      )}
      {owner && <PushedList />}
    </SubPage>
  );
}

function Body({ data }: { data: ReportData }) {
  const first = data.compare[0];
  return (
    <>
      {data.notes.map((n) => (
        <p key={n} className="mc-note">
          {n}
        </p>
      ))}
      <div className="mc-kpis">
        <div className="mc-kpi">
          <small>营业额</small>
          <b>{fen(data.revenue_fen)}</b>
          <span className={`mc-pct${pctClass(first.revenue_pct)}`}>
            {first.label}
            {pctText(first.revenue_pct)}
          </span>
        </div>
        <div className="mc-kpi">
          <small>单数</small>
          <b>
            {data.orders}
            <em>单</em>
          </b>
          <span className={`mc-pct${pctClass(first.orders_pct)}`}>
            {first.label}
            {pctText(first.orders_pct)}
          </span>
        </div>
        <div className="mc-kpi">
          <small>客单价</small>
          <b>{fen(data.avg_fen)}</b>
          <span className={`mc-pct${pctClass(first.avg_pct)}`}>
            {first.label}
            {pctText(first.avg_pct)}
          </span>
        </div>
        <div className="mc-kpi mc-split">
          <small>从哪来</small>
          <span>
            周边好店 <b>{fen(data.shop.revenue_fen)}</b>
          </span>
          <span>
            收银 <b>{fen(data.pos.revenue_fen)}</b>
          </span>
        </div>
      </div>

      {data.compare.length > 1 && (
        <div className="dm-group mc-cmp">
          {data.compare.slice(1).map((c) => (
            <div key={c.label} className="dm-row">
              <span className="dm-tx">
                <b>{c.label}</b>
                <small>
                  当时 {fen(c.before.revenue_fen)} · {c.before.orders} 单
                </small>
              </span>
              <span className={`dm-rv mc-pct${pctClass(c.revenue_pct)}`}>营业额{pctText(c.revenue_pct)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="dm-sec">
        <b>{data.kind === 'day' ? '最近 14 天' : '每天'}</b>
        <span>营业额</span>
      </div>
      <div className="dm-group mc-chart">
        <Trend data={data} />
      </div>

      <div className="dm-sec">
        <b>卖得最好</b>
        <span>前 {data.top.length} 名</span>
      </div>
      <div className="dm-group">
        {data.top.length === 0 && <div className="dm-empty">这段时间没有卖出东西的记录</div>}
        {data.top.map((t, i) => (
          <div key={t.name} className="dm-row">
            <span className="dm-tile dm-c" style={tone(i === 0 ? TONE.red : i < 3 ? TONE.orange : TONE.gray)}>
              <Flame size={18} />
            </span>
            <span className="dm-tx">
              <b>{t.name}</b>
            </span>
            <span className="dm-rv">
              {t.qty} 份 · {fen(t.amount_fen)}
            </span>
          </div>
        ))}
      </div>

      {data.stores.length > 0 && (
        <>
          <div className="dm-sec">
            <b>各门店</b>
          </div>
          <div className="dm-group">
            {data.stores.map((s) => (
              <div key={s.id} className="dm-row">
                <span className="dm-tx">
                  <b>{s.name}</b>
                  <small>
                    {s.orders} 单 · 客单价 {fen(s.avg_fen)}
                  </small>
                </span>
                <span className="dm-rv">{fen(s.revenue_fen)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="dm-sec">
        <b>AI 店长建议</b>
      </div>
      <div className="dm-group mc-advice">
        {data.advice.map((a) => (
          <div key={a} className="dm-row">
            <span className="dm-tile dm-c" style={tone(TONE.yellow)}>
              <Lightbulb size={18} />
            </span>
            <span className="dm-tx">
              <span>{a}</span>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/** 按天的营业额柱状图：最后一天实色；天多（月报）时只隔几天标一个日期 */
function Trend({ data }: { data: ReportData }) {
  const max = Math.max(...data.trend.map((d) => d.revenue_fen), 1);
  const every = data.trend.length > 16 ? 5 : data.trend.length > 8 ? 2 : 1;
  const last = data.trend.length - 1;
  return (
    <div className={`mc-bars mc-trend${data.trend.length > 16 ? ' dense' : ''}`}>
      {data.trend.map((d, i) => {
        const [, m, dd] = d.day.split('-').map(Number);
        const label = i === last || i % every === 0 ? (dd === 1 || i === 0 ? `${m}/${dd}` : String(dd)) : '';
        return (
          <div key={d.day} className={`mc-bar${i === last ? ' on' : ''}`} title={`${d.day} ${fen(d.revenue_fen)}`}>
            {data.trend.length <= 8 && <small>{Math.round(d.revenue_fen / 100)}</small>}
            <i style={{ height: `${Math.max(4, (d.revenue_fen / max) * 100)}%` }} />
            <span>{label}</span>
          </div>
        );
      })}
    </div>
  );
}

/** 每天 8 点推来的日报（周一加周报、1 号加月报）：没看过的带点，点开看全文 */
function PushedList() {
  const [list, setList] = useState<Pushed[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Pushed | null>(null);
  const load = useCallback(
    () =>
      getPushed().then(
        (r) => setList(r.items),
        (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)),
      ),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  const show = (p: Pushed) => {
    setOpen(p);
    if (!p.read) readPushed(p.id).then(load, () => undefined);
  };
  return (
    <>
      <div className="dm-sec">
        <b>每天 8 点推送</b>
        {list && <span>{list.filter((p) => !p.read).length} 份没看</span>}
      </div>
      {error && <div className="dm-banner">推送记录没读出来：{error}</div>}
      <div className="dm-group">
        {!list && !error && <i className="sk dm-row-sk" />}
        {list?.length === 0 && <div className="dm-empty">还没有推送。每天 8 点会把前一天的日报推到这里</div>}
        {list?.slice(0, 10).map((p) => (
          <button key={p.id} className="dm-row" onClick={() => show(p)}>
            <span className="dm-tile dm-c" style={tone(p.kind === 'day' ? TONE.blue : TONE.indigo)}>
              <Send size={17} />
            </span>
            <span className="dm-tx">
              <b>
                {p.label}
                {p.kind_name}
              </b>
              <small>{new Date(p.created_at).toLocaleString('zh-CN', { hour12: false }).slice(0, -3)} 推送</small>
            </span>
            <span className="dm-rv">
              {!p.read && <i className="mc-unread" />}
              <ChevronRight size={16} className="dm-chev" />
            </span>
          </button>
        ))}
      </div>
      {open && (
        <div className="dm-group mc-pushed">
          <pre className="mc-report">{open.text}</pre>
          <button className="dm-btn dm-btn-l dm-btn-s" onClick={() => setOpen(null)}>
            收起
          </button>
        </div>
      )}
    </>
  );
}
