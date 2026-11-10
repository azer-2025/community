import { ArrowLeft, Download } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, download } from '../api/client';
import type { Metrics } from '../api/types';
import { BarChart, LineChart } from '../components/charts';
import { Bar, Card, LoadError, Loading, PageHead, Seg, Stat, UTabs, useAction, useLoad } from '../components/ui';
import { n, pct } from '../format';

type Row = Metrics & { key: number | string; name: string };
interface Overview {
  total: Metrics;
  trend: (Metrics & { label: string })[];
  agents: (Row & { scene_name: string; status_name: string })[];
  communities: (Row & { households: number; per_100: number })[];
  roles: Row[];
}
interface AgentReport {
  agent: { id: number; name: string; scene_name: string; status_name: string };
  total: Metrics;
  trend: (Metrics & { label: string })[];
  communities: Row[];
}

export default function Reports() {
  const [sp, setSp] = useSearchParams();
  const [days, setDays] = useState('30');
  const [unit, setUnit] = useState('day');
  const [tab, setTab] = useState('overview');
  const agentId = sp.get('agent');
  const { run, busy } = useAction();
  const q = `days=${days}&unit=${unit}`;
  return (
    <div className="page">
      <PageHead
        title="智能体报表"
        sub="对话量、独立用户、问答成功率、拒答率、人工转接率、投诉；分智能体、分小区、分角色看差异"
        actions={
          <>
            <Seg
              value={days}
              onChange={setDays}
              items={[
                { value: '7', label: '近 7 天' },
                { value: '30', label: '近 30 天' },
                { value: '60', label: '近 60 天' },
              ]}
            />
            <Seg
              value={unit}
              onChange={setUnit}
              items={[
                { value: 'day', label: '按天' },
                { value: 'week', label: '按周' },
                { value: 'month', label: '按月' },
              ]}
            />
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => run(() => download(`/api/reports/export?${q}`, 'report.xlsx'), '已导出')}
            >
              <Download size={15} /> 导出 Excel
            </button>
          </>
        }
      />
      {agentId ? (
        <AgentView id={agentId} q={q} onBack={() => setSp({}, { replace: true })} />
      ) : (
        <OverviewView
          q={q}
          tab={tab}
          setTab={setTab}
          onAgent={(id) => setSp({ agent: String(id) }, { replace: true })}
        />
      )}
    </div>
  );
}

function Totals({ t }: { t: Metrics }) {
  return (
    <div className="grid g4">
      <Stat
        label="对话量"
        value={n(t.conversations)}
        unit="次"
        foot={
          <>
            对话轮次 <b>{n(t.turns)}</b> · 平均 <b>{t.turns_per_conv}</b> 轮
          </>
        }
      />
      <Stat
        label="独立用户"
        value={n(t.users)}
        unit="人"
        foot={
          <>
            入口曝光 <b>{n(t.exposures)}</b>
          </>
        }
      />
      <Stat
        label="问答成功率"
        value={pct(t.success_rate)}
        foot={
          <>
            拒答率 <b>{pct(t.refuse_rate)}</b>
          </>
        }
      />
      <Stat
        label="人工转接率"
        value={pct(t.transfer_rate)}
        foot={
          <>
            转接 <b>{n(t.transferred)}</b> 次 · 投诉 <b>{t.complaints}</b> 条
          </>
        }
      />
    </div>
  );
}

function Trends({ trend }: { trend: (Metrics & { label: string })[] }) {
  return (
    <div className="grid g2 mt">
      <Card title="对话量趋势">
        <BarChart data={trend} x="label" y="conversations" label="对话量" height={240} highlightLast />
      </Card>
      <Card
        title="成功率与转接率"
        extra={
          <div className="legend">
            <span>
              <i />
              问答成功率
            </span>
            <span>
              <i className="dash" />
              人工转接率
            </span>
          </div>
        }
      >
        <LineChart
          data={trend}
          x="label"
          area={false}
          series={[
            { key: 'success_rate', label: '问答成功率', right: true },
            { key: 'transfer_rate', label: '人工转接率', dash: true, right: true },
          ]}
          height={240}
        />
      </Card>
    </div>
  );
}

function MetricTable({
  rows,
  first,
  onRow,
  extra,
}: {
  rows: Row[];
  first: string;
  onRow?: (r: Row) => void;
  extra?: { label: string; get: (r: Row) => string };
}) {
  const max = Math.max(1, ...rows.map((r) => r.conversations));
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{first}</th>
            <th>对话量</th>
            <th className="r">独立用户</th>
            {extra && <th className="r">{extra.label}</th>}
            <th className="r">成功率</th>
            <th className="r">拒答率</th>
            <th className="r">转接率</th>
            <th className="r">投诉</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={onRow ? 'clickable' : ''} onClick={() => onRow?.(r)}>
              <td className="nowrap cell-title">{r.name}</td>
              <td>
                <div className="bar-cell">
                  <Bar value={r.conversations} max={max} />
                  <span className="num" style={{ minWidth: 48, textAlign: 'right' }}>
                    {n(r.conversations)}
                  </span>
                </div>
              </td>
              <td className="r num">{n(r.users)}</td>
              {extra && <td className="r num">{extra.get(r)}</td>}
              <td className="r num">{pct(r.success_rate)}</td>
              <td className="r num">{pct(r.refuse_rate)}</td>
              <td className="r num">{pct(r.transfer_rate)}</td>
              <td className="r num">{r.complaints}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OverviewView({
  q,
  tab,
  setTab,
  onAgent,
}: {
  q: string;
  tab: string;
  setTab: (t: string) => void;
  onAgent: (id: number) => void;
}) {
  const { data, error, reload } = useLoad(() => api<Overview>(`/api/reports/overview?${q}`), [q]);
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <>
      <Totals t={data.total} />
      <Trends trend={data.trend} />
      <div className="mt">
        <UTabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'overview', label: '分智能体' },
            { value: 'communities', label: '分小区' },
            { value: 'roles', label: '分角色' },
          ]}
        />
        <Card flush>
          {tab === 'overview' && (
            <MetricTable rows={data.agents} first="智能体（点开看详情）" onRow={(r) => onAgent(Number(r.key))} />
          )}
          {tab === 'communities' && (
            <MetricTable
              rows={data.communities}
              first="小区"
              extra={{ label: '每百户对话', get: (r) => String((r as Overview['communities'][number]).per_100) }}
            />
          )}
          {tab === 'roles' && <MetricTable rows={data.roles} first="角色" />}
        </Card>
      </div>
    </>
  );
}

function AgentView({ id, q, onBack }: { id: string; q: string; onBack: () => void }) {
  const { data, error, reload } = useLoad(() => api<AgentReport>(`/api/reports/agents/${id}?${q}`), [id, q]);
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="row" style={{ marginBottom: 14 }}>
        <button className="btn sm ghost" onClick={onBack}>
          <ArrowLeft size={15} /> 全部
        </button>
        <b style={{ fontSize: 16 }}>{data.agent.name}</b>
        <span className="tag">{data.agent.scene_name}</span>
        <span className="tag soft">{data.agent.status_name}</span>
      </div>
      <Totals t={data.total} />
      <Trends trend={data.trend} />
      <Card title="分小区" className="mt" flush>
        <MetricTable rows={data.communities} first="小区" />
      </Card>
    </>
  );
}
