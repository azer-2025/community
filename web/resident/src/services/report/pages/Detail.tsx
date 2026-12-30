import { Camera, ChevronDown, Download, Sparkles, Stethoscope, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { askButler, sendToHealthAsk } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSlidingSeg } from '../../bills/BillsUi';
import { BASE, dayText, deleteReport, type Flag, getReport, type Item } from '../api';
import {
  analyzeBodyZones,
  type BodyZone,
  exportReportPaperPng,
  HandDrawnCircle,
  MedicalBodyMap,
} from '../MedicalBodyMap';
import { usePatient } from '../patient';
import { ReportFollowUp } from '../ReportFollowUp';
import '../report-paper.css';

const ARROW: Record<Flag, string> = { high: '↑', low: '↓', abnormal: '!', normal: '' };

/** 纸质病历单指标行：右侧等宽数值，异常项带手绘蓝笔动态画圈，点按展开大白话解读 */
function PaperItemRow({ item, hidden = false }: { item: Item; hidden?: boolean }) {
  const isBad = item.flag !== 'normal';
  const [open, setOpen] = useState(isBad);
  return (
    <li className={`rp-paper-row${hidden ? ' is-hidden' : ''}`} aria-hidden={hidden || undefined}>
      <div className="rp-paper-row-in">
        <button
          type="button"
          className="rp-paper-row-btn"
          tabIndex={hidden ? -1 : 0}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <div className="rp-paper-row-left">
            <b>{item.name}</b>
            <small>参考 {item.range || '—'}</small>
          </div>
          <div className="rp-paper-row-right">
            <span className={`rp-paper-val-wrap${isBad ? ' is-bad' : ''}`}>
              {isBad && <span className="rp-val-mark">*</span>}
              <span>
                {item.value}
                {ARROW[item.flag]}
              </span>
              {item.unit && <small>{item.unit}</small>}
              {isBad && <HandDrawnCircle tone={item.flag === 'high' ? 'blue' : 'red'} />}
            </span>
            <ChevronDown size={15} className={`rp-item-chev${open ? ' on' : ''}`} />
          </div>
        </button>
        {item.plain && (
          <div className={`rp-paper-plain-wrap${open ? ' is-open' : ''}`}>
            <div className="rp-paper-plain-in">
              <p className="rp-paper-plain">{item.plain}</p>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

export default function Detail() {
  const { id: rid } = useParams();
  const { qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [r, reload, error] = useLoad(() => getReport(Number(rid)), [rid]);
  const [busy, setBusy] = useState(false);
  const [onlyBad, setOnlyBad] = useState(false);
  const [activeZone, setActiveZone] = useState<BodyZone | null>(null);

  const bodyMap = useMemo(() => (r ? analyzeBodyZones(r) : null), [r]);

  if (error) {
    return (
      <div className="r-page rp-page bl-page rp-paper-page">
        <BillsHeader title="报告解读" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!r || !bodyMap) {
    return (
      <div className="r-page rp-page bl-page rp-paper-page">
        <BillsHeader title="报告解读" />
        <DetailSkeleton />
      </div>
    );
  }

  const remove = () => {
    if (!window.confirm('删掉这份报告和解读？删了找不回来')) return;
    setBusy(true);
    deleteReport(r.id).then(
      () => {
        toast('删掉了');
        navigate(`${BASE}${qs}`, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  const askAiDoctor = () =>
    sendToHealthAsk(navigate, {
      prompt:
        r.abnormal_names.length > 0
          ? `我的「${r.title}」标出了异常项：${r.abnormal_names.slice(0, 6).join('、')}，帮我结合症状评估一下。`
          : `我想咨询一下「${r.title}」的体检结果。`,
      source: { kind: 'link', label: '报告解读', to: `${BASE}/r/${r.id}${qs}` },
    });

  const badCount = r.items.filter((i) => i.flag !== 'normal').length;
  const visibleCount = onlyBad ? badCount : r.items.length;
  const segOptions = [
    { value: 'all', label: `全部 ${r.items.length}` },
    { value: 'bad', label: `异常 ${badCount}` },
  ] as const;

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai-health',
      label: '带异常项问 AI 问诊',
      icon: <Stethoscope size={17} strokeWidth={2} />,
      onClick: askAiDoctor,
    },
    {
      key: 'ai-butler',
      label: '问 AI 管家调理建议',
      icon: <Sparkles size={17} strokeWidth={2} />,
      onClick: () =>
        askButler(navigate, {
          prompt: `我的「${r.title}」显示：${r.abnormal_names.length ? `异常项有 ${r.abnormal_names.slice(0, 6).join('、')}` : '暂未标出异常项'}。日常饮食和复查计划该怎么安排？`,
          source: { kind: 'link', label: '报告解读', to: `${BASE}/r/${r.id}${qs}` },
        }),
    },
    ...(r.abnormal_names.some((n) => /血压|血糖|心率|脉搏|体重/.test(n))
      ? [
          {
            key: 'to-chronic',
            label: '异常项去慢病记一笔',
            icon: <Camera size={17} strokeWidth={2} />,
            onClick: () => {
              const joined = r.abnormal_names.join(' ');
              const k = /血压/.test(joined)
                ? 'bp'
                : /血糖/.test(joined)
                  ? 'glucose'
                  : /心率|脉搏/.test(joined)
                    ? 'hr'
                    : 'weight';
              navigate(`/s/chronic/add?kind=${k}${qs ? `&${qs.slice(1)}` : ''}`);
            },
          },
        ]
      : []),
    {
      key: 'new',
      label: '拍新报告',
      icon: <Camera size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/new${qs}`),
    },
    ...(r.can_delete
      ? [
          {
            key: 'del',
            label: busy ? '正在删除…' : '删除这份报告',
            icon: <Trash2 size={17} strokeWidth={2} />,
            danger: true,
            dividerBefore: true,
            disabled: busy,
            onClick: remove,
          },
        ]
      : []),
  ];

  return (
    <div className="r-page rp-page bl-page rp-paper-page">
      <BillsHeader title="报告单" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />
      <div className="r-scroll rp-scroll rp-paper-scroll is-detail">
        {r.urgent && (
          <div className="rp-urgent" role="alert" style={{ marginBottom: 12 }}>
            <Emoji e="🚨" size={24} />
            <div>
              <b>有明显异常，建议尽快到医院就诊</b>
              <small>带上这份报告；如果有胸痛、呼吸困难、意识不清，立刻打 120</small>
            </div>
          </div>
        )}

        {/* 实体暖纸医学报告单 */}
        <article className="rp-paper" aria-label={r.title}>
          <header className="rp-paper-head">
            <div className="rp-paper-brand">
              <strong>MEDICAL</strong>
              <span>{r.label || 'AI 解读单'}</span>
            </div>
            <div className="rp-paper-meta">
              <b>{r.report_date ? dayText(r.report_date) : '近期检查'}</b>
              <span>{r.kind_name}</span>
            </div>
          </header>

          <div className="rp-paper-bar">
            <span>{bodyMap.bannerEn}</span>
            <small>{bodyMap.bannerZh}</small>
          </div>

          <div className="rp-paper-title-wrap">
            <h2>{r.title}</h2>
            {r.hospital && <p className="rp-paper-hosp">{r.hospital}</p>}
          </div>

          {/* 正面 + 背面人体部位智能高亮图谱（与下方胶囊颜色 1:1 严格对应，点击胶囊可聚焦对应部位） */}
          <div className="rp-bodymap-wrap">
            <MedicalBodyMap zones={bodyMap.zones} zoneColors={bodyMap.zoneColors} activeZone={activeZone} />
            {bodyMap.legend.length > 0 && (
              <div className="rp-bodymap-legend">
                {bodyMap.legend.map((lg) => {
                  const isOn = activeZone === lg.zone;
                  return (
                    <button
                      key={lg.label}
                      type="button"
                      className={`rp-legend-chip${isOn ? ' is-active' : ''}`}
                      onClick={() => setActiveZone((prev) => (prev === lg.zone ? null : lg.zone))}
                    >
                      <i style={{ background: lg.color }} />
                      {lg.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 指标明细（异常项手绘蓝笔圈出 + 点击展开大白话） */}
          <div className="rp-paper-filter">
            <span className="rp-paper-sec-lbl">*INDICATORS · 指标明细</span>
            <BillsSlidingSeg
              options={segOptions}
              value={onlyBad ? 'bad' : 'all'}
              onChange={(next) => {
                const isBad = next === 'bad';
                if (isBad === onlyBad) return;
                setOnlyBad(isBad);
              }}
              ariaLabel="筛选指标"
            />
          </div>

          {r.items.length > 0 && (
            <ul className="rp-paper-items">
              {r.items.map((i) => (
                <PaperItemRow key={`${i.name}-${i.value}`} item={i} hidden={onlyBad && i.flag === 'normal'} />
              ))}
            </ul>
          )}
          {visibleCount === 0 && <p className="rp-tip">未筛选到标为异常的项目，请以原报告为准。</p>}

          {/* *STATS 汇总与复查建议 */}
          <div className="rp-paper-stats">
            <div className="rp-paper-bar">
              <span>*STATS &amp; RECHECK</span>
              <small>汇总与复查建议</small>
            </div>
            <div className="rp-stat-rows">
              <div className="rp-stat-row">
                <span>本次解析指标</span>
                <b>{r.items.length} 项</b>
              </div>
              <div className="rp-stat-row">
                <span>标出异常关注</span>
                <b className={r.abnormal > 0 ? 'rp-hi-yellow' : undefined}>
                  {r.abnormal > 0 ? `${r.abnormal} 项异常` : '全部正常'}
                </b>
              </div>
              <div className="rp-stat-row">
                <span>建议随访复查</span>
                <b>{r.rechecks.length} 项</b>
              </div>
            </div>

            {r.rechecks.length > 0 && (
              <ul className="rp-paper-rechecks">
                {r.rechecks.map((raw, idx) => {
                  const c =
                    typeof raw === 'string'
                      ? { item: raw, department: '', why: '' }
                      : { item: raw?.item || '', department: raw?.department || '', why: raw?.why || '' };
                  if (!c.item && !c.why) return null;
                  return (
                    <li key={c.item || `rc-${idx}`} className="rp-paper-recheck">
                      <div className="rp-paper-recheck-top">
                        <b>{c.item || c.why}</b>
                        {c.department && <Pill tone="blue">{c.department}</Pill>}
                      </div>
                      {c.item && c.why && <p>{c.why}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* 纸单底部手写体 AI 医生总结寄语 */}
          {r.summary && (
            <div className="rp-handnote">
              <div className="rp-handnote-label">DOCTOR NOTE · 医生白话总结</div>
              <p>{r.summary}</p>
            </div>
          )}
        </article>

        {/* 原有健康联动（去预约/复查提醒） */}
        <div style={{ marginTop: 14 }}>
          <ReportFollowUp key={r.id} report={r} />
          {r.rechecks.length > 0 && (
            <Link className="r-btn ghost block rp-ask" to="/s/health/" style={{ marginTop: 10 }}>
              <Stethoscope size={18} />
              查看问诊和预约
            </Link>
          )}
        </div>

        <p className="rp-note">
          <Emoji e="⚠️" size={17} className="rp-note-ic" />
          {r.disclaimer}
        </p>

        {/* 底部苹果双胶囊操作栏（随页面滚到底部出现） */}
        <div className="rp-paper-dock">
          <button type="button" className="rp-dock-btn is-ghost" onClick={askAiDoctor}>
            <Stethoscope size={16} strokeWidth={2.2} />
            <span>问 AI 医生</span>
          </button>
          <button
            type="button"
            className="rp-dock-btn is-solid"
            onClick={() => {
              void exportReportPaperPng(r, bodyMap.bannerEn, bodyMap.bannerZh).then(() => toast('报告单已保存'));
            }}
          >
            <Download size={16} strokeWidth={2.2} />
            <span>保存报告单</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Skeleton className="r-scroll rp-scroll rp-paper-scroll">
      <div className="rp-paper">
        <div className="rp-paper-head">
          <Sk w={96} h={24} r={4} />
          <Sk w={84} h={16} r={4} />
        </div>
        <Sk w="100%" h={26} r={2} style={{ marginBottom: 14 }} />
        <Sk w="62%" h={22} r={4} style={{ marginBottom: 14 }} />
        <Sk w="100%" h={180} r={8} style={{ marginBottom: 16 }} />
        <SkText widths={['100%', '92%', '96%', '88%']} size={15} gap={14} />
      </div>
    </Skeleton>
  );
}
