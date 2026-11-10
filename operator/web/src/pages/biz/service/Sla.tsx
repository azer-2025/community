import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, FormButton, ReasonButton, type ServiceOptions, statusMap, timeline, useAct } from '../live';

interface Metric {
  value: number | null;
  score: number;
}
interface Row {
  id: number;
  period: string;
  provider: string;
  provider_name: string;
  orders: number;
  metrics: Record<string, Metric>;
  score: number;
  grade: string;
  penalty: number;
  status: string;
  appeal_note: string;
  bill_id: number | null;
}
interface Detail extends Row {
  events: Ev[];
  history: { period: string; grade: string; score: number }[];
}

const STAGES = [
  { value: 'draft', label: '系统出分' },
  { value: 'confirmed', label: '运营确认 · 等级生效' },
  { value: 'billed', label: '扣罚计入分润' },
];
const TONES = { draft: 'solid', confirmed: 'ok', appeal: 'warn' } as const;
const GRADE_TONE: Record<string, 'ok' | 'solid' | 'warn' | 'danger' | 'dim'> = {
  A: 'ok',
  B: 'solid',
  C: 'warn',
  D: 'danger',
  '-': 'dim',
};
// 流程上：申诉中停在「确认」这一步；已确认且扣罚进了分润单算最后一步
const stageOf = (r: Row) =>
  r.status === 'confirmed' && r.bill_id ? 'billed' : r.status === 'appeal' ? 'confirmed' : r.status;

/** SLA 考核：月底按服务单算五项指标 → 综合分定级 → 确认后等级影响下月派单权重，扣罚进分润。 */
export default function Sla() {
  const opts = useLoad(() => api<ServiceOptions>('/api/service/options'));
  const [period, setPeriod] = useState('');
  const data = useLoad(
    () => api<{ period: string; rows: Row[]; periods: string[] }>(`/api/service/sla?period=${period}`),
    [period],
  );
  const [open, setOpen] = useState<number | null>(null);
  const { me } = useSession();
  const { act } = useAct(data.reload);
  if (opts.error || data.error) return <LoadError error={opts.error || data.error} onRetry={data.reload} />;
  if (!opts.data || !data.data) return <Loading />;
  const o = opts.data;
  const { rows, periods, period: cur } = data.data;
  const metric = (k: string) => o.sla_metrics.find((m) => m.key === k);
  const bad = (k: string, v: number | null) => {
    const m = metric(k);
    if (!m || v == null) return false;
    return m.better === 'low' ? v > m.target : v < m.target;
  };
  return (
    <>
      <ListPage
        live
        title="SLA 考核"
        sub="每月 1 日后按上月派给各服务商的服务单出分；确认后等级生效（影响派单权重），C / D 级扣罚从分润里扣；服务商可以在扣罚发出前申诉"
        actions={
          <>
            {periods.length > 1 && (
              <Seg value={cur} onChange={setPeriod} items={periods.map((p) => ({ value: p, label: p }))} />
            )}
            {me.can_write && (
              <button
                className="btn primary"
                onClick={() => act('/api/service/sla/compute', { period: cur }, '已重新出分（已确认的不动）')}
              >
                重新出分 {cur}
              </button>
            )}
          </>
        }
        stages={STAGES}
        stageOf={stageOf}
        flowTitle={`考核流程（${cur}）`}
        stats={[
          { label: '参与考核', value: rows.length, unit: '家', foot: `单量不足 ${o.sla_min_orders} 单的不评级` },
          {
            label: 'A 级',
            value: rows.filter((r) => r.grade === 'A').length,
            unit: '家',
            foot: `派单权重 ×${o.grade_weight.A}`,
          },
          {
            label: 'C / D 级',
            value: rows.filter((r) => ['C', 'D'].includes(r.grade)).length,
            unit: '家',
            foot: '扣罚 + 降低派单权重',
          },
          {
            label: '扣罚合计',
            value: yuan(rows.filter((r) => r.status !== 'draft').reduce((s, r) => s + r.penalty, 0)),
            foot: `申诉中 ${rows.filter((r) => r.status === 'appeal').length} 家`,
          },
        ]}
        before={
          <div className="grid g-2-1">
            <Card title="考核指标" flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>指标</th>
                      <th>目标</th>
                      <th className="r">权重</th>
                      <th>没达标怎么扣分</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.sla_metrics.map((m) => (
                      <tr key={m.key}>
                        <td>{m.name}</td>
                        <td>
                          {m.better === 'low' ? '≤' : '≥'} {m.target}
                          {m.unit === '%' ? '%' : ` ${m.unit}`}
                        </td>
                        <td className="r">{Math.round(m.weight * 100)}%</td>
                        <td className="sub small">
                          {m.better === 'low' ? '每超出目标 1 倍扣 50 分' : '每差 1 个百分点扣 5 分'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="等级与奖惩">
              <KV
                items={Object.fromEntries(
                  o.sla_grades.map(([s, g]) => [
                    `${g} 级（≥ ${s} 分）`,
                    `派单权重 ×${o.grade_weight[g]}${o.sla_penalty[g] ? `，扣 ${yuan(o.sla_penalty[g])}` : ''}`,
                  ]),
                )}
              />
            </Card>
          </div>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'draft', label: '待确认', filter: (r) => r.status === 'draft' },
          { value: 'appeal', label: '申诉中', filter: (r) => r.status === 'appeal' },
          { value: 'cd', label: 'C / D 级', filter: (r) => ['C', 'D'].includes(r.grade) },
        ]}
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '服务商',
            render: (r) => (
              <>
                <span className="cell-title">{r.provider}</span>
                <span className="cell-sub">{r.orders} 单</span>
              </>
            ),
            nowrap: true,
          },
          ...o.sla_metrics.map((m) => ({
            title: m.name,
            align: 'r' as const,
            render: (r: Row) => {
              const v = r.metrics[m.key]?.value;
              return v == null ? (
                '—'
              ) : (
                <span className={bad(m.key, v) ? 'danger-text' : ''}>{`${v}${m.unit === '%' ? '%' : ''}`}</span>
              );
            },
          })),
          { title: '综合分', render: (r) => <b>{r.grade === '-' ? '—' : r.score}</b>, align: 'r' },
          {
            title: '等级',
            render: (r) => <Tag tone={GRADE_TONE[r.grade]}>{r.grade === '-' ? '不评级' : r.grade}</Tag>,
          },
          {
            title: '扣罚',
            render: (r) => (r.penalty ? <span className="danger-text">{yuan(r.penalty)}</span> : '—'),
            align: 'r',
          },
          { title: '状态', render: (r) => <Status map={statusMap(o.sla_status, TONES)} value={r.status} /> },
        ]}
      />
      {open && <SlaSheet id={open} o={o} onClose={() => setOpen(null)} changed={data.reload} />}
    </>
  );
}

function SlaSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: ServiceOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/service/sla/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/service/sla/${id}/${a}`;
  return (
    <Sheet
      title={x ? `${x.provider} · ${x.period}` : 'SLA'}
      width={620}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.sla_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.bill_id && (
              <button className="btn" onClick={() => navigate(`/finance/profit?id=${x.bill_id}`)}>
                看分润单
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'draft' && (
              <button className="btn primary" onClick={() => act(path('confirm'), {}, '已确认，等级生效')}>
                确认考核
              </button>
            )}
            {me.can_write && x.status === 'confirmed' && x.grade !== '-' && (
              <ReasonButton
                label="模拟服务商申诉"
                title="服务商申诉"
                text="扣罚已经计入并发给对方确认的分润单，就不能再申诉了。"
                need="申诉理由"
                onOk={(r) => act(path('appeal'), { note: r }, '已提交申诉')}
              />
            )}
            {me.can_write && x.status === 'appeal' && (
              <FormButton
                label="复核"
                title="申诉复核"
                primary
                hint="改判后扣罚跟着改；扣罚还在没发出的分润单里的，重算分润即可更新。"
                fields={[
                  {
                    key: 'grade',
                    label: '结论',
                    type: 'select',
                    options: [
                      ['', `维持 ${x.grade} 级`],
                      ...Object.keys(o.sla_penalty)
                        .filter((g) => g !== x.grade)
                        .map((g) => [g, `改判为 ${g} 级（扣 ${yuan(o.sla_penalty[g])}）`] as [string, string]),
                    ],
                  },
                  { key: 'note', label: '复核结论', type: 'textarea' },
                ]}
                onOk={(v) => act(path('resolve'), { grade: v.grade || null, note: v.note }, '复核完成')}
              />
            )}
          </>
        )
      }
    >
      {!x ? (
        <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(x)} failed={x.status === 'appeal'} />
            {x.status === 'appeal' && <div className="notice-bar mt">服务商申诉：{x.appeal_note}</div>}
          </Section>
          <Section
            title="各项指标"
            extra={
              <span className="muted small">
                综合 {x.grade === '-' ? '—' : x.score} 分 · {x.grade === '-' ? '单量不足不评级' : `${x.grade} 级`}
              </span>
            }
          >
            <div className="stack">
              {o.sla_metrics.map((m) => {
                const v = x.metrics[m.key];
                return (
                  <div key={m.key} className="row">
                    <span style={{ width: 96 }}>{m.name}</span>
                    <span className="sub small" style={{ width: 150, whiteSpace: 'nowrap' }}>
                      {v?.value == null ? '—' : `${v.value}${m.unit === '%' ? '%' : ` ${m.unit}`}`}（目标{' '}
                      {m.better === 'low' ? '≤' : '≥'}
                      {m.target}）
                    </span>
                    <div className="grow">
                      <Meter value={v?.score ?? 0} max={100} text={`${v?.score ?? 0} 分`} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
          <Section title="结果">
            <KV
              items={{
                服务商: x.provider_name,
                单量: `${x.orders} 单`,
                等级: x.grade === '-' ? '不评级' : x.grade,
                派单权重: x.grade === '-' ? '不变' : `×${o.grade_weight[x.grade]}`,
                扣罚: x.penalty ? yuan(x.penalty) : '无',
                分润: x.bill_id ? '已计入分润单' : x.penalty ? '确认后下次算分润时扣' : '—',
                近几个月: x.history.map((h) => `${h.period} ${h.grade}`).join('、'),
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
