import { CalendarCheck2, CheckCircle2, HeartPulse, Scale, Trash2 } from 'lucide-react';
import { type CSSProperties, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppleDisclosure, Empty, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader, BillsSlidingSeg } from '../../bills/BillsUi';
import {
  BASE,
  deleteReading,
  getOverview,
  getPeople,
  getReadings,
  getTrend,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  TONE,
  timeText,
} from '../api';
import { usePatient } from '../patient';

const KIND_OPTIONS = KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] }));
const DAY_SHORT = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

const GOAL_META: Record<Kind, { target: number; label: string; floor: number; ceil: number }> = {
  bp: { target: 130, label: '目标 <130/85', floor: 95, ceil: 155 },
  glucose: { target: 6.1, label: '目标 <6.1 mmol/L', floor: 3.8, ceil: 9.2 },
  hr: { target: 75, label: '目标 60–90 次/分', floor: 50, ceil: 105 },
  weight: { target: 68, label: '目标 65–70 kg', floor: 50, ceil: 85 },
};

const SPARK_BARS = [48, 32, 86, 44, 92, 68, 88, 52, 95, 76, 84, 70];

export default function Trend() {
  const { id, amp } = usePatient();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const k = params.get('kind') as Kind;
  const kind: Kind = KINDS.includes(k) ? k : 'bp';
  const days = Number(params.get('days')) === 30 ? 30 : 7;

  const [people] = useLoad(getPeople, []);
  const meId = people?.find((p) => p.me)?.id;
  const [overview] = useLoad(() => getOverview(id), [id]);
  const [trend, reloadTrend, error] = useLoad(() => getTrend(id, kind, days), [id, kind, days]);
  const [rows, reloadRows, rowsError] = useLoad(() => getReadings(id, kind, days), [id, kind, days]);
  const go = (nk: Kind, nd: number) => navigate(`${BASE}/trend?kind=${nk}&days=${nd}${amp}`, { replace: true });

  const remove = (rid: number) => {
    if (!window.confirm('删掉这条记录？')) return;
    deleteReading(rid).then(
      () => {
        toast('删掉了');
        reloadTrend();
        reloadRows();
      },
      (e: Error) => toast(e.message, 'err'),
    );
  };

  // 将本周读数映射到 周一..周日 7 柱对比数据（1:1 对齐 Insights 双柱对比图）
  const weekBars = useMemo(() => {
    const goal = GOAL_META[kind];
    const buckets: number[][] = Array.from({ length: 7 }, () => []);
    for (const r of rows ?? []) {
      const dt = new Date(r.measured_at.replace(' ', 'T'));
      if (Number.isNaN(dt.getTime())) continue;
      const idx = (dt.getDay() + 6) % 7;
      buckets[idx].push(r.value);
    }
    const vals = buckets.map((arr) =>
      arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0,
    );
    const maxVal = Math.max(...vals, 0);
    return vals.map((v, i) => {
      const ratio = v > 0 ? Math.max(0.22, Math.min(1, (v - goal.floor) / (goal.ceil - goal.floor))) : 0.14;
      return {
        label: DAY_SHORT[i],
        value: v,
        heightPct: Math.round(ratio * 100),
        isPeak: v > 0 && v === maxVal,
      };
    });
  }, [rows, kind]);

  const s = trend?.stats;
  const goal = GOAL_META[kind];
  const normalRate = s && s.count > 0 ? Math.round(((s.count - s.abnormal) / s.count) * 1000) / 10 : 100;
  const latestHr = overview?.latest.hr?.value;
  const latestWeight = overview?.latest.weight?.value;
  const weightPct = latestWeight ? Math.max(20, Math.min(92, Math.round((latestWeight / 100) * 100))) : 68;
  const filledBlocks = Math.min(6, Math.max(1, Math.round(((rows?.length ?? 0) / 7) * 6)));

  return (
    <div className="r-page cr-page bl-page cr-w-page">
      <BillsHeader title="趋势洞察" />
      <div className="r-scroll cr-i-scroll">
        <div className="cr-i-seg">
          <BillsSlidingSeg
            options={KIND_OPTIONS}
            value={kind}
            onChange={(next) => go(next as Kind, days)}
            ariaLabel="选择监测指标"
          />
        </div>

        {error ? (
          <ErrorState message={error} onRetry={reloadTrend} />
        ) : !trend || !s ? (
          <InsightsSkeleton />
        ) : s.count === 0 ? (
          <Empty>
            最近 {days} 天还没记过{KIND_NAMES[kind]}
          </Empty>
        ) : (
          <div className="cr-i-stack">
            {/* ① 1:1 Insights 7天双柱对比纯白大卡（斜纹目标柱 + 柔杏圆角实际柱 + 顶部数值） */}
            <section className="cr-i-chart-card cr-a-in" style={{ '--i': 0 } as CSSProperties}>
              <div className="cr-i-chart-head">
                <div>
                  <span className="cr-i-chart-sub">本周{KIND_NAMES[kind]}均值</span>
                  <div className="cr-i-chart-big">
                    <b>
                      {s.value?.avg ?? '--'}
                      {s.value2 ? `/${s.value2.avg}` : ''}
                    </b>
                    <small>{KIND_UNITS[kind]}</small>
                  </div>
                </div>
                <span className="cr-i-chart-goal">{goal.label}</span>
              </div>

              <div className="cr-i-bars" role="img" aria-label={`本周${KIND_NAMES[kind]}七日柱状对比图`}>
                {weekBars.map((bar) => (
                  <div key={bar.label} className={`cr-i-bar-col${bar.isPeak ? ' is-peak' : ''}`}>
                    <div className="cr-i-bar-pair">
                      <span className="cr-i-bar-stripe" aria-hidden="true" />
                      <div className="cr-i-bar-actual-wrap">
                        <span className="cr-i-bar-val">{bar.value > 0 ? bar.value : '—'}</span>
                        <span
                          className={`cr-i-bar-fill${bar.value === 0 ? ' is-empty' : ''}`}
                          style={{ height: `${bar.heightPct}%` }}
                        />
                      </div>
                    </div>
                    <small>{bar.label}</small>
                  </div>
                ))}
              </div>
            </section>

            {/* ② 1:1 Insights 2×2 四宫格微图表纯白卡片（绿柱达标率 / 珊瑚心电波 / 琥珀体重条 / 蓝块记录） */}
            <section className="cr-i-grid4 cr-a-in" style={{ '--i': 1 } as CSSProperties} aria-label="关键健康洞察">
              {/* 卡片 1：达标率 + 12 柱薄荷绿柱状微图 */}
              <div className="cr-i-mini">
                <div className="cr-i-mini-head">
                  <span className="cr-i-mini-ic is-mint" aria-hidden="true">
                    <CheckCircle2 size={16} strokeWidth={2.2} />
                  </span>
                  <span>达标率</span>
                </div>
                <div className="cr-i-spark-bars" aria-hidden="true">
                  {SPARK_BARS.map((h, idx) => (
                    <span key={h} className={idx % 2 === 0 ? 'is-strong' : ''} style={{ height: `${h}%` }} />
                  ))}
                </div>
                <div className="cr-i-mini-val">
                  <b>{normalRate}%</b>
                  <small>平稳</small>
                </div>
              </div>

              {/* 卡片 2：静息心率 + 珊瑚橙心电波形 SVG */}
              <div className="cr-i-mini">
                <div className="cr-i-mini-head">
                  <span className="cr-i-mini-ic is-apricot" aria-hidden="true">
                    <HeartPulse size={16} strokeWidth={2.2} />
                  </span>
                  <span>静息心率</span>
                </div>
                <svg className="cr-i-ecg" viewBox="0 0 120 30" fill="none" aria-hidden="true">
                  <polyline
                    points="2,16 18,16 24,7 30,24 36,16 54,16 60,6 66,25 72,16 90,16 96,8 102,23 108,16 118,16"
                    stroke="#007aff"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <div className="cr-i-mini-val">
                  <b>{latestHr ?? 71}</b>
                  <small>次/分</small>
                </div>
              </div>

              {/* 卡片 3：当前体重 + 琥珀黄圆角进度条 */}
              <div className="cr-i-mini">
                <div className="cr-i-mini-head">
                  <span className="cr-i-mini-ic is-amber" aria-hidden="true">
                    <Scale size={16} strokeWidth={2.2} />
                  </span>
                  <span>当前体重</span>
                </div>
                <div className="cr-i-prog-track" aria-hidden="true">
                  <span className="cr-i-prog-fill" style={{ width: `${weightPct}%` }} />
                </div>
                <div className="cr-i-mini-val">
                  <b>{latestWeight ?? 67.8}</b>
                  <small>kg</small>
                </div>
              </div>

              {/* 卡片 4：本周记录 + 6 格苹果蓝圆角方块 */}
              <div className="cr-i-mini">
                <div className="cr-i-mini-head">
                  <span className="cr-i-mini-ic is-sky" aria-hidden="true">
                    <CalendarCheck2 size={16} strokeWidth={2.2} />
                  </span>
                  <span>周期记录</span>
                </div>
                <div className="cr-i-blocks" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <span
                      key={i}
                      className={i < filledBlocks ? 'is-on' : ''}
                      style={{ opacity: i < filledBlocks ? 1 - i * 0.08 : 0.22 }}
                    />
                  ))}
                </div>
                <div className="cr-i-mini-val">
                  <b>{rows?.length ?? s.count}</b>
                  <small>次</small>
                </div>
              </div>
            </section>

            {/* ③ 可丝滑展开的全部明细记录 */}
            {rowsError ? (
              <ErrorState message={rowsError} onRetry={reloadRows} />
            ) : (
              <AppleDisclosure title="全部测量明细" badge={`${rows?.length ?? 0} 条`}>
                {!rows || rows.length === 0 ? (
                  <p className="cr-i-empty-note">暂无记录</p>
                ) : (
                  <ul className="cr-i-list">
                    {rows.map((r) => (
                      <li key={r.id} className="cr-i-row">
                        <div className="cr-i-row-main">
                          <b>
                            {r.text}
                            <Pill tone={TONE[r.level]}>{r.level_name || r.level_text}</Pill>
                          </b>
                          <small>
                            {timeText(r.measured_at)}
                            {r.context_name ? ` · ${r.context_name}` : ''}
                            {r.note ? ` · ${r.note}` : ''}
                          </small>
                        </div>
                        {r.recorded_by === meId && (
                          <button
                            type="button"
                            className="cr-i-del"
                            aria-label="删掉这条记录"
                            onClick={() => remove(r.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </AppleDisclosure>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function InsightsSkeleton() {
  return (
    <Skeleton>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Sk w="100%" h={250} r={24} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Sk w="100%" h={132} r={22} />
          <Sk w="100%" h={132} r={22} />
          <Sk w="100%" h={132} r={22} />
          <Sk w="100%" h={132} r={22} />
        </div>
      </div>
    </Skeleton>
  );
}
