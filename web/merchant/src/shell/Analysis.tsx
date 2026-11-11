import { ChevronRight, FileSpreadsheet, FileText, Flame, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api/client';
import { WeekBars } from './Chat';
import { useHome } from './home';
import { SubPage } from './Layout';
import { TONE, tone, yuan } from './ui';

interface Period {
  id: number;
  start: string;
  end: string;
  source: string;
  items: number;
  quantity: number;
  amount_fen: number;
}

/** 今天的四个数（演示数据） */
function Kpis() {
  const { demo } = useHome();
  const s = demo?.stats;
  const kpis = s
    ? [
        { label: '今日订单', value: String(s.orders), unit: '单' },
        { label: '营业额', value: yuan(Math.round(s.revenue)), unit: '' },
        { label: '客单价', value: yuan(s.avg), unit: '' },
        { label: '平均接单', value: String(s.acceptMinutes), unit: '分钟' },
      ]
    : [];
  return (
    <div className="mc-kpis">
      {s
        ? kpis.map((k) => (
            <div key={k.label} className="mc-kpi">
              <small>{k.label}</small>
              <b>
                {k.value}
                {k.unit && <em>{k.unit}</em>}
              </b>
            </div>
          ))
        : [0, 1, 2, 3].map((i) => <i key={i} className="sk mc-kpi" />)}
    </div>
  );
}

/** 经营页顶上的「今天」：四个数 + 近 7 天，点进去是接单分析 */
export function Today() {
  const { demo } = useHome();
  const nav = useNavigate();
  const s = demo?.stats;
  return (
    <section data-cat="今天">
      <div className="dm-sec">
        <b>今天</b>
        <span>演示数据</span>
      </div>
      <Kpis />
      <button className="dm-group mc-chart mc-today" onClick={() => nav('/analysis')}>
        <span className="mc-today-h">
          <b>近 7 天接单</b>
          {s && <small>{s.vsYesterday >= 0 ? `比昨天多 ${s.vsYesterday}%` : `比昨天少 ${-s.vsYesterday}%`}</small>}
          <span>
            接单分析
            <ChevronRight size={16} />
          </span>
        </span>
        <WeekBars />
      </button>
    </section>
  );
}

/**
 * 接单分析（二级页）：今天的四个数、近 7 天趋势、热销，点一下让 AI 店长分析或写日报。
 * 接单数据是演示数据（demo.ts），页面上标明。
 */
export function Analysis({ back }: { back: () => void }) {
  const { demo } = useHome();
  const nav = useNavigate();
  const ask = (say: string) => nav('/', { state: { say } });
  const s = demo?.stats;
  return (
    <SubPage title="接单分析" back={back}>
      <div className="dm-sec">
        <b>今天</b>
        <span>演示数据</span>
      </div>
      <Kpis />

      <div className="dm-sec">
        <b>近 7 天接单</b>
        {s && <span>{s.vsYesterday >= 0 ? `比昨天多 ${s.vsYesterday}%` : `比昨天少 ${-s.vsYesterday}%`}</span>}
      </div>
      <div className="dm-group mc-chart">
        <WeekBars />
      </div>

      <div className="dm-sec">
        <b>卖得最好</b>
        {s && (
          <span>
            最忙 {s.peakHour}:00–{s.peakHour + 1}:00
          </span>
        )}
      </div>
      <div className="dm-group">
        {s?.top.map((t, i) => (
          <div key={t.name} className="dm-row">
            <span className="dm-tile dm-c" style={tone(i === 0 ? TONE.red : TONE.orange)}>
              <Flame size={18} />
            </span>
            <span className="dm-tx">
              <b>{t.name}</b>
            </span>
            <span className="dm-rv">
              {t.qty} 份 · {yuan(t.revenue)}
            </span>
          </div>
        ))}
      </div>

      <div className="mc-asks">
        <button className="dm-btn" onClick={() => ask('分析一下今天的接单数据')}>
          <Sparkles size={16} />让 AI 店长分析
        </button>
        <button className="dm-btn dm-btn-l" onClick={() => nav('/report')}>
          <FileText size={16} />
          经营报告
        </button>
      </div>
    </SubPage>
  );
}

/** 导入的销售数据（真实数据，店长）：最近几次导入的统计期，放在经营页最下面 */
export function Imports({ storeId }: { storeId: number | undefined }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<Period[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (storeId === undefined) return;
    api<Period[]>(`/api/merchant/shop/periods?store_id=${storeId}`).then(setRows, (e: unknown) =>
      setError(e instanceof ApiError ? e.message : String(e)),
    );
  }, [storeId]);
  return (
    <>
      <div className="dm-sec">
        <b>导入的销售数据</b>
        {rows && <span>{rows.length} 期</span>}
      </div>
      {error && <div className="dm-banner">销售数据没读出来：{error}</div>}
      <div className="dm-group">
        {!rows && !error && <i className="sk dm-row-sk" />}
        {rows?.slice(0, 3).map((p) => (
          <button key={p.id} className="dm-row" onClick={() => nav('/sales')}>
            <span className="dm-tile dm-c" style={tone(TONE.green)}>
              <FileSpreadsheet size={18} />
            </span>
            <span className="dm-tx">
              <b>{p.start === p.end ? p.start : `${p.start} 至 ${p.end}`}</b>
              <small>
                {p.source} · {p.items} 样商品
              </small>
            </span>
            <span className="dm-rv">
              {yuan(p.amount_fen / 100)}
              <ChevronRight size={16} className="dm-chev" />
            </span>
          </button>
        ))}
        {rows && rows.length === 0 && (
          <button className="dm-row" onClick={() => nav('/sales')}>
            <span className="dm-tile dm-c" style={tone(TONE.green)}>
              <FileSpreadsheet size={18} />
            </span>
            <span className="dm-tx">
              <b>还没导入过</b>
              <small>导入收银流水，日报按真实数据算</small>
            </span>
            <span className="dm-rv">
              去导入
              <ChevronRight size={16} className="dm-chev" />
            </span>
          </button>
        )}
      </div>
    </>
  );
}
