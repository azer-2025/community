import {
  Activity,
  Camera,
  Check,
  ChevronRight,
  PencilLine,
  RefreshCw,
  Smartphone,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import { type CSSProperties, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { askButler, sendToHealthAsk } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import {
  BASE,
  dayText,
  getOverview,
  getPeople,
  getTrend,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  type Reading,
  shortValue,
  TONE,
  timeText,
} from '../api';
import { usePatient } from '../patient';
import { Chart } from './Chart';
import { Who } from './Who';

function Reminders({
  alerts,
  amp,
  onAskHealth,
}: {
  alerts: Reading[];
  amp: string;
  onAskHealth: (a: Reading) => void;
}) {
  return (
    <section id="cr-alerts" className="cr-a-in" style={{ '--i': 2 } as CSSProperties}>
      {alerts.length > 0 && <h3 className="r-sec-title">最近 7 天的提醒</h3>}
      {alerts.length === 0 ? (
        <div className="r-card cr-ok">
          <span className="cr-check" aria-hidden="true">
            <Check size={15} strokeWidth={3} />
          </span>
          最近 7 天的记录没有异常提醒
        </div>
      ) : (
        <ul className="cr-alerts">
          {alerts.map((a) => (
            <li key={a.id} className={a.level}>
              <Emoji
                e={a.level === 'urgent' ? '🚨' : '⚠️'}
                size={21}
                tile={40}
                color={a.level === 'urgent' ? 'var(--red)' : 'var(--orange)'}
              />
              <div>
                <b>
                  {a.kind_name} {a.text} · {a.level_name}
                </b>
                <small>{timeText(a.measured_at)}</small>
                <p>{a.advice}</p>
                {a.level !== 'urgent' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Link className="r-btn ghost" to={`${BASE}/add?kind=${a.kind}${amp}`}>
                      同项复测
                    </Link>
                    <button type="button" className="r-btn ghost" onClick={() => onAskHealth(a)}>
                      问 AI 问诊
                    </button>
                    <Link className="r-btn ghost" to={`/s/medication/${amp ? `?${amp.slice(1)}` : ''}`}>
                      核对今日用药
                    </Link>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Home() {
  const { id, qs, amp } = usePatient();
  const navigate = useNavigate();
  const [activeKind, setActiveKind] = useState<Kind>('bp');
  const [paneDir, setPaneDir] = useState<'none' | 'fwd' | 'back'>('none');
  const prevIdx = useRef(0);

  const [people] = useLoad(getPeople, []);
  const [overview, reload, error] = useLoad(() => getOverview(id), [id]);
  const [trend, reloadTrend, trendError] = useLoad(
    () => getTrend(id, activeKind, 7).then((t) => ({ forId: id, t })),
    [id, activeKind],
  );

  // 切换家人时，旧读数和旧曲线不能显示在新名字下面，也不能带着新成员的参数跳转。
  const data = (id === undefined ? overview?.person.me : overview?.person.id === id) ? overview : undefined;
  const activeTrend = data && trend && trend.forId === id && trend.t.kind === activeKind ? trend.t : undefined;
  const whose = data && !data.person.me ? `${data.person.name} · ` : '';

  const selectKind = (next: Kind) => {
    if (next === activeKind) return;
    const nextIdx = KINDS.indexOf(next);
    setPaneDir(nextIdx >= prevIdx.current ? 'fwd' : 'back');
    prevIdx.current = nextIdx;
    setActiveKind(next);
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '带数据问 AI 管家',
      icon: <Sparkles size={17} strokeWidth={2} />,
      onClick: () => {
        const cur = data?.latest[activeKind];
        askButler(navigate, {
          prompt: cur
            ? `我最近一次${KIND_NAMES[activeKind]}是 ${shortValue(cur)} ${KIND_UNITS[activeKind]}（${cur.level_name || cur.level_text}），帮我结合日常饮食和作息给点建议。`
            : '我想了解一下日常慢病监测（血压/血糖/心率）的注意事项和记录频率。',
          source: { kind: 'link', label: '慢病管理', to: `${BASE}/${qs}` },
        });
      },
    },
    {
      key: 'add',
      label: '记一笔',
      icon: <PencilLine size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/add?kind=${activeKind}${amp}`),
    },
    {
      key: 'scan',
      label: '拍血压计',
      icon: <Camera size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/scan${qs}`),
    },
    {
      key: 'trend',
      label: '全部趋势',
      icon: <Activity size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/trend?kind=${activeKind}${amp}`),
    },
    {
      key: 'followups',
      label: '随访记录',
      icon: <Stethoscope size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/followups${qs}`),
    },
    {
      key: 'devices',
      label: data && !data.person.me ? '设备管理' : '我的设备',
      icon: <Smartphone size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/devices${qs}`),
    },
    {
      key: 'reload',
      label: '刷新数据',
      icon: <RefreshCw size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        reload();
        reloadTrend();
      },
    },
  ];

  const currentReading = data?.latest[activeKind];
  const hasUrgent = !!data?.alerts.some((a) => a.level === 'urgent');
  const alertCount = data?.alerts.length ?? 0;
  const stats = activeTrend?.stats;

  const jumpAlerts = () => {
    document.getElementById('cr-alerts')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const askHealthForAlert = (a: Reading) =>
    sendToHealthAsk(navigate, {
      prompt: `最近测得${a.kind_name} ${a.text}（${a.level_name}），${a.advice || '帮我评估一下需要注意什么'}`,
      source: { kind: 'link', label: '慢病管理', to: `${BASE}/${qs}` },
    });

  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="慢病管理" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />
      <div className="r-scroll cr-scroll is-home">
        {people && <Who people={people} current={id} path={BASE} />}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <>
            {/* ① 顶部精简状态条（接口无每日目标，只展示今日已记次数） */}
            <div className="cr-a-status cr-a-in" style={{ '--i': 0 } as CSSProperties}>
              <div className="cr-a-status-left">
                <span className="cr-a-date">
                  {whose}今天 · {dayText(data.today)}
                </span>
                <span className="cr-a-count">
                  {data.measured_today ? `已记 ${data.measured_today} 次` : '今天还没记'}
                </span>
              </div>
              <button
                type="button"
                className={`cr-a-badge${hasUrgent ? ' is-urgent' : alertCount > 0 ? ' is-warn' : ''}`}
                onClick={jumpAlerts}
              >
                <span className="cr-a-dot" aria-hidden="true" />
                {alertCount > 0 ? `${alertCount} 条提醒` : '近 7 天平稳'}
              </button>
            </div>

            {hasUrgent && <Reminders alerts={data.alerts} amp={amp} onAskHealth={askHealthForAlert} />}

            {/* ② 嵌入式 7 天实时走势仪主卡 */}
            <section className="cr-a-monitor cr-a-in" style={{ '--i': 1 } as CSSProperties}>
              <div className="cr-a-strip" role="tablist" aria-label="选择体征指标">
                <span
                  className="cr-a-strip-thumb"
                  aria-hidden="true"
                  style={{ transform: `translate3d(${Math.max(0, KINDS.indexOf(activeKind)) * 100}%, 0, 0)` }}
                />
                {KINDS.map((k) => {
                  const r = data.latest[k];
                  const on = k === activeKind;
                  const askHealthForAlert = (a: Reading) =>
                    sendToHealthAsk(navigate, {
                      prompt: `最近测得${a.kind_name} ${a.text}（${a.level_name}），${a.advice || '帮我评估一下需要注意什么'}`,
                      source: { kind: 'link', label: '慢病管理', to: `${BASE}/${qs}` },
                    });

                  return (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      className={`cr-a-chip${on ? ' is-on' : ''}`}
                      onClick={() => selectKind(k)}
                    >
                      <span className="cr-a-chip-top">
                        <span className={`cr-a-chip-dot${r ? ` is-${r.level}` : ''}`} aria-hidden="true" />
                        {KIND_NAMES[k]}
                      </span>
                      <span className={`cr-a-chip-val${r ? '' : ' is-empty'}`}>{r ? shortValue(r) : '--'}</span>
                    </button>
                  );
                })}
              </div>

              <div
                key={`${data.person.id}-${activeKind}`}
                className={`cr-a-pane${paneDir === 'fwd' ? ' is-fwd' : paneDir === 'back' ? ' is-back' : ''}`}
              >
                <div className="cr-a-readout">
                  <div className="cr-a-readout-main">
                    <div className="cr-a-val-row">
                      <b
                        className={currentReading ? (currentReading.level === 'urgent' ? 'is-urgent' : '') : 'is-none'}
                      >
                        {currentReading ? shortValue(currentReading) : '还没记过'}
                      </b>
                      <small>{KIND_UNITS[activeKind]}</small>
                    </div>
                    <div className="cr-a-meta">
                      {currentReading ? (
                        <>
                          <Pill tone={TONE[currentReading.level]}>
                            {currentReading.level_name || currentReading.level_text}
                          </Pill>
                          <time dateTime={currentReading.measured_at}>{timeText(currentReading.measured_at)}</time>
                          {currentReading.context_name && <span>· {currentReading.context_name}</span>}
                        </>
                      ) : (
                        <span>最近 7 天暂无{KIND_NAMES[activeKind]}读数</span>
                      )}
                    </div>
                  </div>
                  <Link className="cr-a-more" to={`${BASE}/trend?kind=${activeKind}&days=30${amp}`}>
                    30 天
                    <ChevronRight size={14} strokeWidth={2.4} aria-hidden="true" />
                  </Link>
                </div>

                <div className="cr-a-chart-box">
                  {trendError ? (
                    <div className="cr-a-chart-empty">
                      <span>走势图暂时没加载出来</span>
                      <button type="button" onClick={reloadTrend}>
                        重试
                      </button>
                    </div>
                  ) : !activeTrend || !stats ? (
                    <Skeleton>
                      <Sk w="100%" r={12} style={{ aspectRatio: '340 / 180' }} />
                    </Skeleton>
                  ) : stats.count === 0 || activeTrend.points.length === 0 ? (
                    <div className="cr-a-chart-empty">
                      <span>最近 7 天还没记过{KIND_NAMES[activeKind]}</span>
                      <Link to={`${BASE}/add?kind=${activeKind}${amp}`}>去记一笔</Link>
                    </div>
                  ) : (
                    <>
                      <Chart
                        kind={activeKind}
                        points={activeTrend.points}
                        start={activeTrend.start}
                        end={activeTrend.end}
                      />
                      <div className="cr-a-chart-foot">
                        <div className="cr-a-chart-foot-left">
                          <span>
                            7 天均值{' '}
                            <b>
                              {stats.value?.avg}
                              {stats.value2 ? `/${stats.value2.avg}` : ''}
                            </b>
                          </span>
                          {stats.abnormal > 0 && (
                            <span>
                              异常 <b className="is-bad">{stats.abnormal} 次</b>
                            </span>
                          )}
                        </div>
                        {activeKind === 'bp' ? (
                          <span className="cr-legend">
                            <i className="main" aria-hidden="true" />
                            高压
                            <i className="second" aria-hidden="true" />
                            低压
                          </span>
                        ) : (
                          <span>近 7 天共 {stats.count} 条</span>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>

            {/* ③ 异常提醒 / 平稳条 */}
            {!hasUrgent && <Reminders alerts={data.alerts} amp={amp} onAskHealth={askHealthForAlert} />}

            {/* ④ 随访 / 设备双砖 */}
            <div className="cr-a-tiles cr-a-in" style={{ '--i': 3 } as CSSProperties}>
              <Link className="cr-a-tile" to={`${BASE}/followups${qs}`}>
                <div className="cr-a-tile-top">
                  <span className="cr-a-tile-ic is-accent" aria-hidden="true">
                    <Stethoscope size={18} strokeWidth={2} />
                  </span>
                  <ChevronRight size={16} className="cr-row-go" aria-hidden="true" />
                </div>
                <div>
                  <b>随访记录</b>
                  <small>
                    {data.next_followup?.next_on ? `下次 ${dayText(data.next_followup.next_on)}` : '查看医生随访记录'}
                  </small>
                </div>
              </Link>
              <Link className="cr-a-tile" to={`${BASE}/devices${qs}`}>
                <div className="cr-a-tile-top">
                  <span className="cr-a-tile-ic" aria-hidden="true">
                    <Smartphone size={18} strokeWidth={2} />
                  </span>
                  <ChevronRight size={16} className="cr-row-go" aria-hidden="true" />
                </div>
                <div>
                  <b>{data.person.me ? '我的设备' : '设备'}</b>
                  <small>{data.devices ? `已绑 ${data.devices} 台` : '绑定自动同步'}</small>
                </div>
              </Link>
            </div>

            <div className="cr-a-notes cr-a-in" style={{ '--i': 4 } as CSSProperties}>
              <p className="cr-note">
                <Emoji e="🔒" size={15} />
                只有本人、同住的家人和老人档案里授权的家属能看；有异常会提醒本人和授权家属。
              </p>
              <p className="cr-note">
                <Emoji e="⚠️" size={15} />
                {data.disclaimer}
              </p>
            </div>
          </>
        )}
      </div>
      {data && !error && (
        <div className="cr-actions cr-dock">
          <Link className="r-btn ghost" to={`${BASE}/add?kind=${activeKind}${amp}`}>
            <PencilLine size={19} />
            记一笔
          </Link>
          <Link className="r-btn primary" to={`${BASE}/scan${qs}`}>
            <Camera size={19} />
            拍血压计
          </Link>
        </div>
      )}
    </div>
  );
}

/** 与新布局同尺寸的占位骨架，不预设测量值和分级。 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <div className="cr-a-status">
        <div className="cr-a-status-left">
          <Sk w={118} h={16} r={6} />
          <Sk w={74} h={24} r={12} />
        </div>
        <Sk w={84} h={26} r={13} />
      </div>
      <section className="cr-a-monitor" style={{ marginTop: 14 }}>
        <div className="cr-a-strip">
          {KINDS.map((k) => (
            <div key={k} className="cr-a-chip">
              <Sk w={34} h={12} r={5} />
              <Sk w={42} h={15} r={6} />
            </div>
          ))}
        </div>
        <div className="cr-a-readout">
          <div className="cr-a-readout-main">
            <Sk w={140} h={34} r={10} />
            <Sk w={124} h={16} r={6} style={{ marginTop: 6 }} />
          </div>
          <Sk w={64} h={30} r={15} />
        </div>
        <div className="cr-a-chart-box">
          <Sk w="100%" r={12} style={{ aspectRatio: '340 / 180' }} />
        </div>
      </section>
      <Sk w="100%" h={46} r={18} style={{ marginTop: 14 }} />
      <div className="cr-a-tiles" style={{ marginTop: 14 }}>
        <div className="cr-a-tile">
          <Sk w={34} h={34} r={12} />
          <div>
            <Sk w={68} h={16} r={6} />
            <Sk w={92} h={12} r={5} style={{ marginTop: 6 }} />
          </div>
        </div>
        <div className="cr-a-tile">
          <Sk w={34} h={34} r={12} />
          <div>
            <Sk w={68} h={16} r={6} />
            <Sk w={78} h={12} r={5} style={{ marginTop: 6 }} />
          </div>
        </div>
      </div>
      <div className="cr-a-notes" style={{ marginTop: 14 }}>
        <SkText widths={['100%', '68%']} size={12} gap={7} />
      </div>
    </Skeleton>
  );
}
