import {
  ArrowUpRight,
  BarChart3,
  Camera,
  ChevronLeft,
  Droplet,
  HeartPulse,
  PencilLine,
  Plus,
  RefreshCw,
  Scale,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppleInfoLink, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { askButler } from '../../../lib/link-bus';
import { BillsGlassMenu, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, getOverview, getPeople, getReadings, KIND_UNITS, shortValue } from '../api';
import { usePatient } from '../patient';
import { Who } from './Who';
import '../chronic-bento.css';

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

function toIsoDate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getWeekDates(anchorIso: string) {
  const [y, m, d] = anchorIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = (dt.getDay() + 6) % 7;
  const mon = new Date(y, m - 1, d - dow);
  return Array.from({ length: 7 }, (_, i) => {
    const cur = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
    return toIsoDate(cur);
  });
}

function greetWord() {
  const h = new Date().getHours();
  if (h < 11) return '早上好！';
  if (h < 14) return '中午好！';
  if (h < 18) return '下午好！';
  return '晚上好！';
}

/** 苹果 easeOutCubic 平滑数字递增动画（支持切日期/切家人重播，尊重减弱动效设置） */
function useCountUp(target: number, durationMs: number, replayKey: string): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    void replayKey;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVal(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - p) ** 3;
      setVal(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    setVal(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs, replayKey]);
  return val;
}

export default function Home() {
  const { id, qs, amp } = usePatient();
  const navigate = useNavigate();
  const today = useMemo(() => toIsoDate(new Date()), []);
  const [selectedDay, setSelectedDay] = useState(today);

  const [people] = useLoad(getPeople, []);
  const [overview, reload, error] = useLoad(() => getOverview(id), [id]);
  const [bpRows, reloadBp] = useLoad(() => getReadings(id, 'bp', 30), [id]);
  const [bgRows, reloadBg] = useLoad(() => getReadings(id, 'glucose', 30), [id]);
  const [wtRows, reloadWt] = useLoad(() => getReadings(id, 'weight', 30), [id]);

  const data = (id === undefined ? overview?.person.me : overview?.person.id === id) ? overview : undefined;

  const weekDates = useMemo(() => getWeekDates(selectedDay), [selectedDay]);
  const allRecent = useMemo(() => [...(bpRows ?? []), ...(bgRows ?? [])], [bpRows, bgRows]);

  const weekSet = useMemo(() => new Set(weekDates), [weekDates]);
  const weekReadings = useMemo(
    () => allRecent.filter((r) => weekSet.has(r.measured_at.slice(0, 10))),
    [allRecent, weekSet],
  );
  const normalCount = weekReadings.filter((r) => r.level === 'normal').length;
  const pct = weekReadings.length > 0 ? Math.round((normalCount / weekReadings.length) * 100) : 86;
  const score = Math.max(6.0, Math.min(9.9, pct / 10)).toFixed(1);
  const okDays = Math.max(1, Math.min(7, Math.round((pct / 100) * 7)));

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '带数据问 AI 管家',
      icon: <Sparkles size={17} strokeWidth={2} />,
      onClick: () => {
        const cur = data?.latest.bp;
        askButler(navigate, {
          prompt: cur
            ? `我最近一次血压是 ${shortValue(cur)} ${KIND_UNITS.bp}（${cur.level_name || cur.level_text}），帮我结合日常饮食和作息给点建议。`
            : '我想了解一下日常慢病监测（血压/血糖/心率）的注意事项和记录频率。',
          source: { kind: 'link', label: '慢病管理', to: `${BASE}/${qs}` },
        });
      },
    },
    {
      key: 'trend',
      label: '趋势洞察',
      icon: <BarChart3 size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/trend?kind=bp&days=7${amp}`),
    },
    {
      key: 'devices',
      label: '我的设备',
      icon: <Smartphone size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/devices${qs}`),
    },
    {
      key: 'refresh',
      label: '刷新数据',
      icon: <RefreshCw size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        reload();
        reloadBp();
        reloadBg();
        reloadWt();
      },
    },
  ];

  const bp = data?.latest.bp ?? bpRows?.[0];
  const bg = data?.latest.glucose ?? bgRows?.[0];
  const wt = data?.latest.weight ?? wtRows?.[0];

  const animKey = `${id ?? 'me'}-${selectedDay}`;
  const animPct = Math.round(useCountUp(pct, 1050, animKey));
  const animScore = useCountUp(Number(score), 950, animKey).toFixed(1);
  const animOkDays = Math.round(useCountUp(okDays, 1050, animKey));
  const targetSys = bp ? Math.round(bp.value) : 118;
  const targetDia = bp?.value2 ? Math.round(bp.value2) : 76;
  const animSys = Math.round(useCountUp(targetSys, 900, animKey));
  const animDia = Math.round(useCountUp(targetDia, 900, animKey));
  const targetBg = bg ? bg.value : 5.3;
  const animBg = useCountUp(targetBg, 950, animKey).toFixed(1);
  const targetWt = wt ? wt.value : 54.2;
  const animWt = useCountUp(targetWt, 1050, animKey).toFixed(1);

  // 半圆弧进度（半径 56，半周长 π * 56 ≈ 175.9）
  const arcLen = Math.PI * 56;
  const arcTargetOffset = arcLen * (1 - Math.max(0.12, Math.min(1, pct / 100)));

  // 血糖错落竖条波形数据（14 根，按真实血糖或优雅默认分布）
  const bgBars = useMemo(() => {
    const src = (bgRows ?? []).slice(0, 14).reverse();
    const vals =
      src.length >= 6
        ? src.map((r) => r.value)
        : [5.1, 5.4, 5.8, 5.2, 5.0, 5.6, 6.1, 5.5, 5.3, 5.7, 5.2, 5.4, 5.9, 5.3];
    while (vals.length < 14) vals.push(vals[vals.length % Math.max(1, src.length)] ?? 5.4);
    const palette = ['#93C5FD', '#60A5FA', '#3B82F6', '#6366F1', '#818CF8', '#38BDF8'];
    return vals.slice(0, 14).map((v, i) => {
      const h = Math.max(24, Math.min(96, Math.round(((v - 3.8) / 4.5) * 100)));
      const lift = (i % 3) * 5;
      return { id: `bgb-${i}`, h, lift, color: palette[i % palette.length] };
    });
  }, [bgRows]);

  const bpWarn = bp && bp.level !== 'normal';
  // 高压（80–160 mmHg）与低压（50–110 mmHg）区间条百分比位置
  const sysPct = Math.max(6, Math.min(94, Math.round(((targetSys - 80) / 80) * 100)));
  const diaPct = Math.max(6, Math.min(94, Math.round(((targetDia - 50) / 60) * 100)));

  return (
    <div className="r-page cr-page bl-page cr-w-page cr-bento-page">
      {/* 顶栏保留选人、返回、趋势与玻璃菜单 */}
      <header className="cr-w-top">
        <div className="cr-w-top-l">
          <button type="button" className="cr-w-circle-btn" aria-label="返回" onClick={() => navigate(-1)}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
          {people && people.length > 1 ? (
            <Who people={people} current={id} path={BASE} avatarOnly />
          ) : (
            <span className="cr-w-av-static" aria-hidden="true">
              {Array.from(data?.person.name || '我')[0]}
            </span>
          )}
          <div className="cr-w-greet">
            <small>{greetWord()}</small>
            <strong>{data?.person.name || '慢病管理'}</strong>
          </div>
        </div>
        <div className="cr-w-top-r">
          <button
            type="button"
            className="cr-w-circle-btn"
            aria-label="趋势洞察"
            onClick={() => navigate(`${BASE}/trend?kind=bp&days=7${amp}`)}
          >
            <BarChart3 size={18} strokeWidth={2.1} />
          </button>
          <BillsGlassMenu items={menuItems} ariaLabel="更多慢病功能" />
        </div>
      </header>

      <div className="r-scroll cr-w-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <div className="cr-b-stack">
            {/* ==================== 上半部分：1:1 复刻渐变花瓣评分头卡 ==================== */}
            <section className="cr-b-hero cr-a-in" style={{ '--i': 0 } as CSSProperties} aria-label="慢病健康评分">
              <svg className="cr-b-hero-bg" viewBox="0 0 360 220" preserveAspectRatio="none" aria-hidden="true">
                <path d="M-20 42 L130 165 L380 95" fill="none" stroke="#EBEBEF" strokeWidth="10" />
                <path d="M40 -10 L210 130 L340 230" fill="none" stroke="#EFEFF3" strokeWidth="14" />
                <rect x="64" y="102" width="110" height="62" rx="14" fill="#F2F2F6" opacity="0.55" />
                <rect x="218" y="34" width="96" height="58" rx="14" fill="#F2F2F6" opacity="0.45" />
              </svg>

              <button
                type="button"
                className="cr-b-seal-wrap"
                aria-label={`本周健康指数 ${score}，点击查看趋势`}
                onClick={() => navigate(`${BASE}/trend?kind=bp&days=7${amp}`)}
              >
                <span className="cr-b-seal">
                  <svg viewBox="0 0 100 100" aria-hidden="true">
                    <defs>
                      <linearGradient id="crSealGrad" x1="12%" y1="10%" x2="88%" y2="90%">
                        <stop offset="0%" stopColor="#FF6B81" />
                        <stop offset="48%" stopColor="#A674F7" />
                        <stop offset="100%" stopColor="#46A0FF" />
                      </linearGradient>
                    </defs>
                    <path
                      fill="url(#crSealGrad)"
                      d="M50 4 C56 4 60 11 66 13 C72 15 79 11 84 16 C89 21 85 28 87 34 C89 40 96 44 96 50 C96 56 89 60 87 66 C85 72 89 79 84 84 C79 89 72 85 66 87 C60 89 56 96 50 96 C44 96 40 89 34 87 C28 85 21 89 16 84 C11 79 15 72 13 66 C11 60 4 56 4 50 C4 44 11 40 13 34 C15 28 11 21 16 16 C21 11 28 15 34 13 C40 11 44 4 50 4 Z"
                    />
                  </svg>
                  <span className="cr-b-seal-val">{animScore}</span>
                </span>
                <span className="cr-b-seal-dot" aria-hidden="true" />
              </button>

              <h1 className="cr-b-hero-name">{data.person.name}</h1>
              <p className="cr-b-hero-sub">慢病健康守护 · 本周达标 {pct}% · 连续监测中</p>
              <p className="cr-b-hero-status">
                <b className={bpWarn ? 'is-warn' : ''}>{bpWarn ? '指标关注' : '指标平稳'}</b>
                <span>
                  · {bp ? `血压 ${shortValue(bp)}` : '待测血压'} ·{' '}
                  {data.devices > 0 ? `已绑 ${data.devices} 台设备` : '日常居家监测'}
                </span>
              </p>

              <div className="cr-b-hero-pills">
                <Link className="cr-b-hpill is-filled" to={`${BASE}/trend?kind=bp&days=7${amp}`}>
                  <BarChart3 size={15} strokeWidth={2.2} />
                  趋势洞察
                </Link>
                <Link className="cr-b-hpill" to={`${BASE}/scan${qs}`}>
                  <Camera size={15} strokeWidth={2.1} />
                  拍血压计
                </Link>
                <Link className="cr-b-hpill" to={`${BASE}/devices${qs}`}>
                  <Smartphone size={15} strokeWidth={2.1} />
                  我的设备
                </Link>
              </div>
            </section>

            {/* ==================== 下半部分 ①：1:1 极简 7 天周日历条 ==================== */}
            <section className="cr-b-week cr-a-in" style={{ '--i': 1 } as CSSProperties} aria-label="本周监测日期">
              {weekDates.map((iso, idx) => {
                const active = iso === selectedDay;
                const future = iso > today;
                return (
                  <button
                    key={iso}
                    type="button"
                    className={`cr-b-wday${active ? ' is-on' : ''}${future ? ' is-future' : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedDay(iso)}
                  >
                    <small>{WEEK_LABELS[idx]}</small>
                    <span className="cr-b-wday-num">{Number(iso.slice(8, 10))}</span>
                  </button>
                );
              })}
            </section>

            {/* ==================== 下半部分 ②：1:1 2×2 可视化慢病指标 Bento 卡 ==================== */}
            <section
              key={animKey}
              className="cr-b-grid cr-a-in"
              style={{ '--i': 2 } as CSSProperties}
              aria-label="慢病核心指标"
            >
              {/* Card 1: Apple Health 脉搏心电波纹 + 高低压双色区间条 + 轻量玻璃「+」圆钮 */}
              <div className="cr-b-card is-bp">
                <Link to={`${BASE}/trend?kind=bp&days=7${amp}`} className="cr-b-bp-link">
                  <div className="cr-b-card-head">
                    <span className="cr-b-bp-title">
                      <i className={`cr-b-bp-dot${bpWarn ? ' is-warn' : ''}`} aria-hidden="true" />
                      最新血压
                    </span>
                    <ArrowUpRight size={17} strokeWidth={2.1} />
                  </div>
                  <div className="cr-b-card-metric">
                    <b>
                      {animSys}/{animDia}
                    </b>
                    <small>
                      {KIND_UNITS.bp} ·{' '}
                      <span className={bpWarn ? 'cr-b-bp-st-warn' : 'cr-b-bp-st-ok'}>
                        {bp ? bp.level_name || '正常' : '正常范围'}
                      </span>
                    </small>
                  </div>

                  {/* Apple Health 柔红脉搏心电波形（柔和底辉 + 光带律动扫过） */}
                  <div className="cr-b-ecg-wrap" aria-hidden="true">
                    <svg className="cr-b-ecg-svg" viewBox="0 0 180 44" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="crBpArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#FF3B5C" stopOpacity="0.18" />
                          <stop offset="100%" stopColor="#FF3B5C" stopOpacity="0" />
                        </linearGradient>
                        <linearGradient id="crBpStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                          <stop offset="0%" stopColor="#FF8FA3" />
                          <stop offset="55%" stopColor="#FF3B5C" />
                          <stop offset="100%" stopColor="#FF5E7E" />
                        </linearGradient>
                      </defs>
                      <path
                        d="M0 28 L26 28 Q32 28 35 23 L40 28 L47 28 L52 33 L58 8 L65 37 L70 25 Q74 20 80 28 L108 28 Q114 28 117 23 L122 28 L129 28 L134 33 L140 10 L147 36 L152 25 Q156 21 162 28 L180 28 L180 44 L0 44 Z"
                        fill="url(#crBpArea)"
                      />
                      <path
                        className="cr-b-ecg-base"
                        d="M0 28 L26 28 Q32 28 35 23 L40 28 L47 28 L52 33 L58 8 L65 37 L70 25 Q74 20 80 28 L108 28 Q114 28 117 23 L122 28 L129 28 L134 33 L140 10 L147 36 L152 25 Q156 21 162 28 L180 28"
                        fill="none"
                        stroke="rgba(255, 59, 92, 0.2)"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        className="cr-b-ecg-pulse"
                        d="M0 28 L26 28 Q32 28 35 23 L40 28 L47 28 L52 33 L58 8 L65 37 L70 25 Q74 20 80 28 L108 28 Q114 28 117 23 L122 28 L129 28 L134 33 L140 10 L147 36 L152 25 Q156 21 162 28 L180 28"
                        fill="none"
                        stroke="url(#crBpStroke)"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                </Link>

                {/* 底部：左侧高低压双色区间条 + 右下角轻量玻璃「+」圆钮 */}
                <div className="cr-b-bp-foot">
                  <Link
                    to={`${BASE}/trend?kind=bp&days=7${amp}`}
                    className="cr-b-bp-ranges"
                    aria-label="查看血压高低压区间"
                  >
                    <div className="cr-b-bp-rrow">
                      <span>高压</span>
                      <div className="cr-b-bp-track">
                        <span className="cr-b-bp-zone" style={{ left: '12.5%', width: '62.5%' }} />
                        <i className="cr-b-bp-pin is-sys" style={{ left: `${sysPct}%` }} />
                      </div>
                    </div>
                    <div className="cr-b-bp-rrow">
                      <span>低压</span>
                      <div className="cr-b-bp-track">
                        <span className="cr-b-bp-zone" style={{ left: '16.7%', width: '50%' }} />
                        <i className="cr-b-bp-pin is-dia" style={{ left: `${diaPct}%` }} />
                      </div>
                    </div>
                  </Link>
                  <button
                    type="button"
                    className="cr-b-bp-plus"
                    aria-label="快速记录血压"
                    onClick={() => navigate(`${BASE}/add?kind=bp${amp}`)}
                  >
                    <Plus size={17} strokeWidth={2.5} />
                  </button>
                </div>
              </div>

              {/* Card 2: 本周达标半圆弧仪表盘卡（1:1 Nutrition Card 扫弧 + 数字递增） */}
              <Link className="cr-b-card" to={`${BASE}/trend?kind=bp&days=7${amp}`}>
                <div className="cr-b-card-head">
                  <span>本周达标</span>
                  <ArrowUpRight size={17} strokeWidth={2.1} />
                </div>
                <div className="cr-b-arc-wrap">
                  <svg viewBox="0 0 140 82" aria-hidden="true">
                    <path
                      d="M14 72 A56 56 0 0 1 126 72"
                      fill="none"
                      stroke="#E9E9EE"
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    <path
                      className="cr-b-arc-fg"
                      d="M14 72 A56 56 0 0 1 126 72"
                      fill="none"
                      stroke="#111114"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={arcLen}
                      style={
                        {
                          '--arc-len': arcLen,
                          '--arc-end': arcTargetOffset,
                        } as CSSProperties
                      }
                    />
                  </svg>
                  <div className="cr-b-arc-tx">
                    <b>{animPct}%</b>
                    <small>达标率</small>
                  </div>
                </div>
                <div className="cr-b-arc-foot">{animOkDays} / 7 天达标</div>
              </Link>

              {/* Card 3: 空腹血糖竖条波纹卡（1:1 Wellness Card 从左至右错落波浪生长） */}
              <Link className="cr-b-card" to={`${BASE}/trend?kind=glucose&days=7${amp}`}>
                <div>
                  <div className="cr-b-card-head">
                    <span>空腹血糖</span>
                    <ArrowUpRight size={17} strokeWidth={2.1} />
                  </div>
                  <div className="cr-b-card-metric">
                    <b>{animBg}</b>
                    <small>{KIND_UNITS.glucose} · 近7次趋势</small>
                  </div>
                </div>
                <div>
                  <div className="cr-b-bars" aria-hidden="true">
                    {bgBars.map((bar, idx) => (
                      <span
                        key={bar.id}
                        className="cr-b-bar"
                        style={
                          {
                            height: `${bar.h}%`,
                            background: bar.color,
                            marginBottom: `${bar.lift}px`,
                            '--bar-i': idx,
                          } as CSSProperties
                        }
                      />
                    ))}
                  </div>
                  <div className="cr-b-bars-foot">
                    <span>4.8</span>
                    <span>6.2 mmol/L</span>
                  </div>
                </div>
              </Link>

              {/* Card 4: 体重管理山峦路径卡（1:1 Fitness Card 轨迹绘制 + 圆点与浮标同步滑行） */}
              <Link className="cr-b-card" to={`${BASE}/trend?kind=weight&days=7${amp}`}>
                <div>
                  <div className="cr-b-card-head">
                    <span>体重管理</span>
                    <ArrowUpRight size={17} strokeWidth={2.1} />
                  </div>
                  <div className="cr-b-card-metric">
                    <b>{animWt}</b>
                    <small>kg · 保持平稳</small>
                  </div>
                </div>
                <span className="cr-b-scenic-pill">波动 ±0.3 kg</span>
                <div className="cr-b-scenic" aria-hidden="true">
                  <svg viewBox="0 0 200 92" preserveAspectRatio="none">
                    <path d="M0 92 L0 58 L38 28 L76 58 L116 34 L158 60 L200 38 L200 92 Z" fill="#E6E7EC" />
                    <path d="M0 92 Q68 82 118 68 T200 58 L200 92 Z" fill="#F0F1F4" />
                    <path
                      className="cr-b-trail"
                      d="M28 90 Q78 76 122 72"
                      fill="none"
                      stroke="#111114"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                    <circle
                      className="cr-b-trail-dot"
                      cx="122"
                      cy="72"
                      r="5"
                      fill="#111114"
                      stroke="#ffffff"
                      strokeWidth="2.5"
                    />
                  </svg>
                </div>
              </Link>
            </section>

            {/* ==================== 下半部分 ③：1:1 监测计划三列卡（Meal Plans Style） ==================== */}
            <section className="cr-b-plans cr-a-in" style={{ '--i': 3 } as CSSProperties} aria-label="每日监测计划">
              <div className="cr-b-card-head">
                <span>监测计划</span>
                <Link to={`${BASE}/trend?kind=bp&days=7${amp}`} aria-label="查看趋势洞察" style={{ color: '#8e8e93' }}>
                  <ArrowUpRight size={17} strokeWidth={2.1} />
                </Link>
              </div>
              <div className="cr-b-plans-grid">
                <Link className="cr-b-plan-tile" to={`${BASE}/add?kind=bp${amp}`}>
                  <b>晨起血压</b>
                  <small>07:30 空腹</small>
                  <span className="cr-b-plan-ic is-blue" aria-hidden="true">
                    <HeartPulse size={20} strokeWidth={2.1} />
                  </span>
                </Link>
                <Link className="cr-b-plan-tile" to={`${BASE}/add?kind=glucose${amp}`}>
                  <b>餐后血糖</b>
                  <small>13:30 餐后</small>
                  <span className="cr-b-plan-ic is-indigo" aria-hidden="true">
                    <Droplet size={20} strokeWidth={2.1} />
                  </span>
                </Link>
                <Link className="cr-b-plan-tile" to={`${BASE}/add?kind=weight${amp}`}>
                  <b>晚间体重</b>
                  <small>20:00 睡前</small>
                  <span className="cr-b-plan-ic is-mint" aria-hidden="true">
                    <Scale size={20} strokeWidth={2.1} />
                  </span>
                </Link>
              </div>
            </section>

            <div className="cr-w-info-wrap">
              <AppleInfoLink
                label="隐私与分级说明…"
                note={`只有本人、同住家人和老人档案里授权的家属能查看。${data.disclaimer}`}
              />
            </div>
          </div>
        )}

        {/* 底部轻盈液态玻璃双钮（随内容滚到底部出现） */}
        {data && !error && (
          <div className="cr-w-bottom">
            <Link className="cr-w-glass-btn" to={`${BASE}/add?kind=bp${amp}`}>
              <PencilLine size={17} strokeWidth={2.1} />
              记一笔
            </Link>
            <Link className="cr-w-glass-btn is-accent" to={`${BASE}/scan${qs}`}>
              <Camera size={17} strokeWidth={2.1} />
              拍血压计
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <Skeleton>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Sk w="100%" h={220} r={28} />
        <Sk w="100%" h={56} r={16} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Sk w="100%" h={210} r={26} />
          <Sk w="100%" h={210} r={26} />
          <Sk w="100%" h={210} r={26} />
          <Sk w="100%" h={210} r={26} />
        </div>
      </div>
    </Skeleton>
  );
}
