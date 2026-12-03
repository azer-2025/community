import { ArrowRight } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { BarChart, HBars, LineChart } from '../../../components/charts';
import { Card, LoadError, Loading, press, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { BizHead, KV, Meter, Section, StatRow, Status, Tag, Timeline } from '../kit';
import { FormButton, statusMap, timeline, useAct } from '../live';
import Credits from './Credits';
import { type ComputeOptions, hourText, type NodeRow, pctText, RENTAL_TONE, type Rental } from './computeKit';
import HubUsage from './HubUsage';

interface Usage {
  day: string;
  nodes: (NodeRow & {
    avg: number;
    peak: number;
    peak_hour: number;
    idle_hours: number;
    idle_card_hours: number;
    rented: number;
    avg7: number;
    suggest: boolean;
    renting: { orders: number; running: number; cards: number };
  })[];
  trend: { label: string; gpu: number; edge: number }[];
  uses: { key: string; name: string; card_hours: number }[];
  card_hours: number;
}

/** 闲时出租那一列：出租中 / 已挂出 / 建议挂出 / 未挂 */
function RentCell({ n }: { n: Usage['nodes'][number] }) {
  if (n.renting.orders) return <Tag tone="warn">出租中 · {n.renting.orders} 单</Tag>;
  if (n.rentable) return <Tag tone="ok">已挂出</Tag>;
  if (n.suggest) return <Tag tone="solid">建议挂出</Tag>;
  return <Tag tone="dim">未挂</Tag>;
}

/** 算力利用率：机房 GPU 和小区边缘盒子一天里的忙闲（按平台真实的 AI 负载算），闲的挂到闲时出租。 */
export default function Utilization() {
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<ComputeOptions>('/api/compute/options'));
  const u = useLoad(() => api<Usage>('/api/compute/usage'));
  const open = Number(sp.get('id')) || null;
  if (opts.error || u.error) return <LoadError error={opts.error || u.error} onRetry={u.reload} />;
  if (!opts.data || !u.data) return <Loading />;
  const o = opts.data;
  const d = u.data;
  const cards = d.nodes.reduce((s, n) => s + n.cards, 0);
  const avg = d.nodes.reduce((s, n) => s + n.avg * n.cards, 0) / cards;
  const kindCards = (k: string) => d.nodes.filter((n) => n.kind === k).reduce((s, n) => s + n.cards, 0);
  const overall = d.trend.map((t) => (t.gpu * kindCards('gpu') + t.edge * kindCards('edge')) / cards);
  const peakAt = overall.indexOf(Math.max(...overall));
  const valleyAt = overall.indexOf(Math.min(...overall));
  const idle = d.uses.find((x) => x.key === 'idle')?.card_hours ?? 0;
  const suggest = d.nodes.filter((n) => n.suggest);
  const day = d.day.slice(5);
  const edges = d.nodes.filter((n) => n.kind === 'edge');

  return (
    <div className="page">
      <BizHead
        live
        title="算力利用率"
        sub={`按平台真实的 AI 负载算：每天各小区各智能体的对话轮数 × 每轮 Token、开发者智能体的调用，按小时分布折成各节点忙的卡数，再叠加闲时出租；近 7 天社区负载日均低于 ${pctText(o.low_util)} 的节点建议挂闲时出租`}
        actions={
          <button className="btn primary" onClick={() => navigate('/compute/idle')}>
            去闲时出租撮合 <ArrowRight size={15} />
          </button>
        }
      />
      <HubUsage />
      <Credits />
      <StatRow
        items={[
          { label: '昨日平均利用率', value: pctText(avg), foot: `${d.nodes.length} 个节点 · ${cards} 张卡 · 含出租` },
          {
            label: '峰值时段',
            value: d.trend[peakAt].label,
            foot: `机房 GPU ${pctText(d.trend[peakAt].gpu)} · 边缘盒子 ${pctText(d.trend[peakAt].edge)}`,
          },
          {
            label: '昨日闲置',
            value: Math.round(idle).toLocaleString('zh-CN'),
            unit: '卡时',
            foot: `占全部 ${d.card_hours.toLocaleString('zh-CN')} 卡时的 ${pctText(idle / d.card_hours)}`,
          },
          {
            label: '建议挂出租',
            value: suggest.length,
            unit: '个节点',
            foot: `谷值 ${d.trend[valleyAt].label}，${pctText(overall[valleyAt])}`,
          },
        ]}
      />
      <div className="grid g-2-1 mt">
        <Card title="24 小时利用率" hint={`昨天（${day}）· 含闲时出租 · 实线机房 GPU、虚线边缘盒子`}>
          <LineChart
            data={d.trend}
            x="label"
            series={[
              { key: 'gpu', label: '机房 GPU', right: true },
              { key: 'edge', label: '边缘盒子', right: true, dash: true },
            ]}
            height={260}
            area={false}
          />
        </Card>
        <Card title="算力用在哪" hint={`昨天卡时占比 · 共 ${d.card_hours.toLocaleString('zh-CN')} 卡时`}>
          <HBars
            items={d.uses.map((x) => ({ name: x.name, value: Math.round((x.card_hours / d.card_hours) * 1000) / 10 }))}
            fmt={(v) => `${v}%`}
          />
          <p className="muted small mt">
            云端模型（DeepSeek、通义千问）的生成不占自有显卡，只有调用前后的检索重排和内容安全审核在机房 B 区跑。
          </p>
        </Card>
      </div>
      {suggest.length > 0 && (
        <div className="notice-bar mt">
          {suggest.map((n) => n.name).join('、')} 近 7 天社区负载日均低于 {pctText(o.low_util)}
          ，还没挂闲时出租，昨天闲着 {Math.round(suggest.reduce((s, n) => s + n.idle_card_hours, 0))} 卡时。
          <button className="link" onClick={() => setSp({ id: String(suggest[0].id) }, { replace: true })}>
            去看看
          </button>
        </div>
      )}
      <Card title="节点" className="mt" hint={`昨天（${day}）· 闲时窗口按最近 7 天预测、给社区留够保底后`} flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>节点</th>
                <th>类型</th>
                <th>位置 / 资产方</th>
                <th className="r">卡数</th>
                <th>日均利用率</th>
                <th className="r">峰值</th>
                <th className="r">闲置卡时</th>
                <th>闲时窗口</th>
                <th>闲时出租</th>
              </tr>
            </thead>
            <tbody>
              {d.nodes.map((n) => (
                <tr key={n.id} className="clickable" {...press(() => setSp({ id: String(n.id) }, { replace: true }))}>
                  <td>
                    <span className="cell-title">{n.name}</span>
                    <span className="cell-sub mono">{n.device_sn || n.code}</span>
                  </td>
                  <td className="nowrap">{o.node_kinds[n.kind]}</td>
                  <td>
                    <span className="sub">{n.place}</span>
                    <span className="cell-sub">{n.owner}</span>
                  </td>
                  <td className="r">{n.cards}</td>
                  <td style={{ minWidth: 150 }}>
                    <Meter value={n.avg} />
                  </td>
                  <td className="r nowrap">
                    {pctText(n.peak)} <span className="muted small">{hourText(n.peak_hour)}</span>
                  </td>
                  <td className="r">{Math.round(n.idle_card_hours)}</td>
                  <td className="nowrap">
                    {n.window ? (
                      <>
                        {n.window.text} <span className="muted small">· {n.window.cards} 卡</span>
                      </>
                    ) : (
                      <span className="muted">没有</span>
                    )}
                  </td>
                  <td className="nowrap">
                    <RentCell n={n} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="分小区边缘盒子" className="mt" hint="近 7 天社区负载日均利用率（不含出租）">
        <HBars
          items={edges.map((n) => ({ name: n.community ?? n.name, value: Math.round(n.avg7 * 1000) / 10 }))}
          fmt={(v) => `${v}%`}
        />
      </Card>
      {open && <NodeSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={u.reload} />}
    </div>
  );
}

interface NodeDetail extends NodeRow {
  day: string;
  avg: number;
  peak: number;
  peak_hour: number;
  idle_hours: number;
  idle_card_hours: number;
  avg7: number;
  capacity: number;
  hours: ({ label: string; util: number } & Record<string, number | string>)[];
  days: { day: string; avg: number; peak: number }[];
  night: string;
  plan: { label: string; busy: number; reserve: number; booked: number; free: number; surge: number }[];
  rentals: Rental[];
  surges: { start_at: string; hours: number; cards: number; note: string }[];
  events: { at: string; actor: string; action: string; note: string }[];
}

function NodeSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: ComputeOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const navigate = useNavigate();
  const { me } = useSession();
  const d = useLoad(() => api<NodeDetail>(`/api/compute/nodes/${id}`), [id]);
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const n = d.data;
  const S = statusMap(o.status, RENTAL_TONE);
  const wls = Object.keys(o.workloads);
  const sums = n
    ? wls.map((k) => ({ k, v: n.hours.reduce((s, h) => s + (Number(h[k]) || 0), 0) })).filter((x) => x.v > 0.05)
    : [];
  const nightHours = Array.from({ length: o.night.to - o.night.from }, (_, i) => o.night.from + i);
  return (
    <Sheet
      title={n?.name ?? '节点'}
      width={680}
      onClose={onClose}
      extra={n && <Tag tone={n.rentable ? 'ok' : 'dim'}>{n.rentable ? '已挂闲时出租' : '未挂闲时出租'}</Tag>}
      footer={(close) =>
        n && (
          <>
            {me.can_write && (
              <FormButton
                label="模拟：今晚社区负载突增"
                title={`模拟 ${n.night.slice(5)} 早上结束的这晚社区负载突增`}
                hint="外部事件（停水停电通知、暴雨等引起夜间集中咨询）。跑这晚的出租任务时，社区实际负载超出可用就让路。"
                fields={[
                  {
                    key: 'start',
                    label: '从几点起',
                    type: 'select',
                    options: nightHours.map((k) => [String(k), hourText(k)]),
                    init: '0',
                  },
                  {
                    key: 'hours',
                    label: '持续几小时',
                    type: 'select',
                    options: ['1', '2', '3', '4', '5', '6'].map((x) => [x, `${x} 小时`]),
                    init: '2',
                  },
                  { key: 'cards', label: `多占几张卡（最多 ${n.cards}）`, type: 'number', init: '2' },
                  { key: 'note', label: '事由', init: '小区停水通知发出后，夜里居民集中问来水时间' },
                ]}
                onOk={(v) =>
                  act(
                    `/api/compute/nodes/${n.id}/surge`,
                    { start: Number(v.start), hours: Number(v.hours), cards: Number(v.cards), note: v.note },
                    '已登记社区负载突增',
                  )
                }
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write &&
              (n.rentable ? (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => act(`/api/compute/nodes/${n.id}/rentable`, { on: false }, '已撤下闲时出租')}
                >
                  撤下闲时出租
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    act(
                      `/api/compute/nodes/${n.id}/rentable`,
                      { on: true, note: `近 7 天社区负载日均 ${pctText(n.avg7)}` },
                      '已挂出闲时出租，撮合时会算进供给',
                    )
                  }
                >
                  挂出闲时出租
                </button>
              ))}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!n && !d.error && <Loading />}
      {n && (
        <>
          <Section title="节点">
            <KV
              items={{
                编号: <span className="mono">{n.code}</span>,
                类型: `${o.node_kinds[n.kind]}${n.zone ? ` · ${n.zone} 区` : ''}`,
                位置: n.place,
                资产方: n.owner,
                ...(n.kind === 'edge' ? { 设备: `${n.model} · SN ${n.device_sn}（设备台账）` } : {}),
                显卡: `${n.gpu} × ${n.cards}`,
                单卡能力: `每小时约 ${n.capacity} 万等效 token`,
                闲时出租底价: `¥${n.floor} / 卡时`,
                '近 7 天社区负载': `日均 ${pctText(n.avg7)}${!n.rentable && n.avg7 < o.low_util ? '，低于建议线，建议挂闲时出租' : ''}`,
              }}
            />
          </Section>
          <Section
            title={`昨天（${n.day.slice(5)}）24 小时`}
            extra={
              <span className="muted small">
                日均 {pctText(n.avg)} · 峰值 {pctText(n.peak)}（{hourText(n.peak_hour)}）· 闲置{' '}
                {Math.round(n.idle_card_hours)} 卡时
              </span>
            }
          >
            <LineChart
              data={n.hours.map((h) => ({ label: h.label, util: h.util }))}
              x="label"
              series={[{ key: 'util', label: '利用率', right: true }]}
              height={170}
              area={false}
            />
            {sums.length > 0 && (
              <table className="table mt">
                <thead>
                  <tr>
                    <th>负载</th>
                    <th className="r">卡时</th>
                    <th className="r">占全天</th>
                  </tr>
                </thead>
                <tbody>
                  {sums.map((x) => (
                    <tr key={x.k}>
                      <td>{o.workloads[x.k]}</td>
                      <td className="r">{x.v.toFixed(1)}</td>
                      <td className="r">{pctText(x.v / (n.cards * 24))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
          <Section title="近 7 天日均利用率（%）">
            <BarChart
              data={n.days.map((x) => ({ label: x.day.slice(5), avg: Math.round(x.avg * 1000) / 10 }))}
              x="label"
              y="avg"
              label="日均利用率 %"
              height={140}
              highlightLast
            />
          </Section>
          <Section
            title={`${n.night.slice(5)} 早上结束的这晚怎么排`}
            extra={<span className="muted small">社区负载按最近 7 天同时段平均预测</span>}
          >
            <table className="table">
              <thead>
                <tr>
                  <th>时段</th>
                  <th className="r">社区预测（卡）</th>
                  <th className="r">保底（卡）</th>
                  <th className="r">已排出租</th>
                  <th className="r">还能租</th>
                  <th>突增</th>
                </tr>
              </thead>
              <tbody>
                {n.plan.map((p) => (
                  <tr key={p.label}>
                    <td className="mono">{p.label}</td>
                    <td className="r">{p.busy.toFixed(2)}</td>
                    <td className="r">{p.reserve}</td>
                    <td className="r">{p.booked || <span className="muted">—</span>}</td>
                    <td className="r">
                      <b>{p.free}</b>
                    </td>
                    <td>{p.surge ? <Tag tone="danger">+{p.surge} 卡</Tag> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small mt">
              保底 = max({o.reserve_min[n.kind]} 卡, 预测负载 × {1 + o.headroom}{' '}
              向上取整)；执行时社区实际负载（含突增）超出可用，出租让路。
            </p>
          </Section>
          {n.rentals.length > 0 && (
            <Section title="这台的出租单">
              <ul className="list">
                {n.rentals.map((r) => (
                  <li key={r.id} className="clickable" {...press(() => navigate(`/compute/idle?id=${r.id}`))}>
                    <div className="li-main">
                      <div className="li-title">{r.task}</div>
                      <div className="li-sub">
                        <span className="mono">{r.no}</span> · {r.tenant} · {r.cards} 卡 · {r.window ?? '—'} ·{' '}
                        {r.nights.length} 晚
                      </div>
                    </div>
                    <Status map={S} value={r.status} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {n.surges.length > 0 && (
            <Section title="社区负载突增">
              <ul className="list">
                {n.surges.map((s) => (
                  <li key={s.start_at}>
                    <div className="li-main">
                      <div className="li-title">
                        {dt(s.start_at)} 起 {s.hours} 小时 · 多占 {s.cards} 卡
                      </div>
                      <div className="li-sub">{s.note}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {n.events.length > 0 && (
            <Section title="处理记录">
              <Timeline items={timeline(n.events, (x) => dt(x))} />
            </Section>
          )}
        </>
      )}
    </Sheet>
  );
}
