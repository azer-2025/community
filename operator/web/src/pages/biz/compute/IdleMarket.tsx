import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import {
  FlowStrip,
  KV,
  ListPage,
  Meter,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Tag,
  Timeline,
  yuan,
} from '../kit';
import { type Ev, left, ReasonButton, statusMap, timeline, useAct } from '../live';
import { type ComputeOptions, type NodeRow, RENTAL_TONE, type Rental } from './computeKit';

interface Supply {
  night: string;
  nodes: (NodeRow & { tonight: number; tonight_match: number })[];
}

interface RentalDetail extends Rental {
  runs: { night: string; window: string; plan: number; got: number; hours: number[]; rework: boolean }[];
  comp_rate: number;
  events: Ev[];
}

interface Cand {
  node_id: number;
  node: string;
  code: string;
  kind: 'gpu' | 'edge';
  cards: number;
  floor: number;
  ok: boolean;
  why: string[];
  window: string | null;
  spare: number | null;
  risk: number | null;
}

const spec = (x: Rental) =>
  `${x.gpu} × ${x.cards} 卡 × ${x.hours}h × ${x.nights.length - x.rework_nights.length} 晚${x.rework_nights.length ? ` + 补跑 ${x.rework_nights.length} 晚` : ''}`;
const thisMonth = (iso: string | null) =>
  !!iso && dt(iso, true).slice(0, 7) === dt(new Date().toISOString(), true).slice(0, 7);

/** 闲时出租撮合：夜里闲着的机房 GPU、小区边缘盒子留够社区保底后挂出来，撮合给高校、企业的训练 / 推理任务，按卡时计费、月底出应收。 */
export default function IdleMarket() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const opts = useLoad(() => api<ComputeOptions>('/api/compute/options'));
  const list = useLoad(() => api<Rental[]>('/api/compute/rentals'));
  const sup = useLoad(() => api<Supply>('/api/compute/supply'));
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.status, RENTAL_TONE);
  const stages: Stage[] = Object.entries(o.stages).map(([value, label]) => ({ value, label }));
  const done = rows.filter((x) => thisMonth(x.accepted_at));
  const doneAmount = done.reduce((s, x) => s + x.amount, 0);
  const edgeAmount = done.filter((x) => x.node?.kind === 'edge').reduce((s, x) => s + x.amount, 0);
  const onNodes = sup.data?.nodes.filter((n) => n.rentable) ?? [];
  const reload = () => {
    list.reload();
    sup.reload();
  };
  return (
    <>
      <ListPage
        live
        title="闲时出租撮合"
        sub={`社区 AI 白天和晚饭后忙、夜里闲：夜里 22 点到 8 点，给社区留够保底余量后的空卡租给高校和企业，按卡时计价；社区负载突增时出租让路，让出的卡时不收费、另补偿 ${Math.round(o.preempt_comp * 100)}%。边缘盒子的出租收入按设备给资产方分成`}
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 代录需求
            </button>
          )
        }
        stages={stages}
        stageOf={(x) => x.stage}
        flowTitle="撮合流程"
        stats={[
          {
            label: '今晚可出租显卡',
            value: onNodes.reduce((s, n) => s + (n.window?.cards ?? 0), 0),
            unit: '张',
            foot: `${onNodes.length} 个节点挂出 · 已锁定 ${onNodes.reduce((s, n) => s + n.tonight, 0)} 张`,
          },
          {
            label: '本月成交',
            value: done.length,
            unit: '单',
            foot: `验收通过 · ${done.reduce((s, x) => s + x.card_hours, 0).toLocaleString('zh-CN')} 卡时`,
          },
          {
            label: '本月成交额',
            value: yuan(doneAmount),
            foot: `其中边缘盒子 ${yuan(edgeAmount)}，资产方分成由设备模块出分润单`,
          },
          {
            label: '待撮合需求',
            value: rows.filter((x) => x.status === 'list').length,
            unit: '单',
            foot: `待锁定 ${rows.filter((x) => x.status === 'match').length} · 待验收 ${rows.filter((x) => x.status === 'accept').length}`,
          },
        ]}
        before={
          <Card
            title="供给（闲时窗口）"
            hint={`按最近 7 天社区负载预测、给社区留够保底后 · 今晚指 ${sup.data?.night.slice(5) ?? ''} 早上结束的这晚`}
            flush
          >
            {sup.error && <LoadError error={sup.error} onRetry={sup.reload} />}
            {sup.data && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>节点</th>
                      <th>资产方</th>
                      <th>显卡</th>
                      <th className="r">卡数</th>
                      <th>闲时窗口</th>
                      <th className="r">可租卡数</th>
                      <th className="r">底价（元 / 卡时）</th>
                      <th className="r">今晚已排</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sup.data.nodes.map((n) => (
                      <tr key={n.id}>
                        <td>
                          <span className="cell-title">{n.name}</span>
                          <span className="cell-sub mono">{n.device_sn || n.code}</span>
                        </td>
                        <td className="sub">{n.owner}</td>
                        <td className="nowrap">{n.gpu}</td>
                        <td className="r">{n.cards}</td>
                        <td className="nowrap">
                          {!n.rentable ? (
                            <Tag tone="dim">没挂出租</Tag>
                          ) : n.window ? (
                            n.window.text
                          ) : (
                            <span className="muted">没有</span>
                          )}
                        </td>
                        <td className="r">
                          {n.rentable && n.window ? n.window.cards : <span className="muted">—</span>}
                        </td>
                        <td className="r">{n.floor}</td>
                        <td className="r nowrap">
                          {n.tonight ? <Tag tone="warn">锁定 {n.tonight} 张</Tag> : null}
                          {n.tonight_match ? <Tag tone="soft">撮合 {n.tonight_match} 张</Tag> : null}
                          {!n.tonight && !n.tonight_match && <span className="muted">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          {
            value: 'todo',
            label: '要处理',
            filter: (x: Rental) => ['list', 'match', 'accept'].includes(x.status),
          },
          {
            value: 'doing',
            label: '进行中',
            filter: (x: Rental) => ['lock', 'run'].includes(x.status),
          },
          { value: 'billing', label: '待出账 / 已出账', filter: (x: Rental) => x.stage === 'settle' },
          { value: 'cancel', label: '已取消', filter: (x: Rental) => x.status === 'cancel' },
        ]}
        search={(x) => `${x.no} ${x.tenant} ${x.task}`}
        searchHint="搜单号、需求方、任务"
        rows={rows}
        onRow={(x) => setSp({ id: String(x.id) }, { replace: true })}
        columns={[
          {
            title: '需求',
            render: (x) => (
              <>
                <span className="cell-title">{x.task}</span>
                <span className="cell-sub">
                  {x.tenant} · <span className="mono">{x.no}</span>
                </span>
              </>
            ),
          },
          { title: '类型', render: (x) => x.kind, nowrap: true },
          { title: '显卡 × 卡数 × 时长', render: spec, nowrap: true },
          { title: '出价', render: (x) => `¥${x.price}/卡时`, align: 'r', nowrap: true },
          {
            title: '金额',
            align: 'r',
            nowrap: true,
            render: (x) =>
              x.done_nights ? (
                <b>{yuan(x.amount)}</b>
              ) : (
                <span className="muted" title="还没跑，按计划卡时 × 出价">
                  约 {yuan(x.planned_amount)}
                </span>
              ),
          },
          {
            title: '撮合到',
            render: (x) =>
              x.node ? (
                <>
                  <span className="sub">{x.node.name}</span>
                  <span className="cell-sub">每晚 {x.window}</span>
                </>
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '首晚', render: (x) => x.start_date.slice(5), nowrap: true },
          { title: '状态', render: (x) => <Status map={S} value={x.status} /> },
        ]}
      />
      {open && (
        <RentalSheet
          id={open}
          o={o}
          S={S}
          stages={stages}
          onClose={() => setSp({}, { replace: true })}
          changed={reload}
        />
      )}
      {creating && (
        <NewDemand
          o={o}
          onClose={() => setCreating(false)}
          onOk={async (body) => {
            const r = await api<{ id: number }>('/api/compute/rentals', { method: 'POST', json: body });
            reload();
            setSp({ id: String(r.id) }, { replace: true });
          }}
        />
      )}
    </>
  );
}

function RentalSheet({
  id,
  o,
  S,
  stages,
  onClose,
  changed,
}: {
  id: number;
  o: ComputeOptions;
  S: StatusMap;
  stages: Stage[];
  onClose: () => void;
  changed: () => void;
}) {
  const navigate = useNavigate();
  const { me } = useSession();
  const d = useLoad(() => api<RentalDetail>(`/api/compute/rentals/${id}`), [id]);
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const [matching, setMatching] = useState(false);
  const x = d.data;
  const path = (a: string) => `/api/compute/rentals/${id}/${a}`;
  const due = x?.hold_until ? left(x.hold_until) : x?.accept_until ? left(x.accept_until) : null;
  return (
    <Sheet
      title={x?.task ?? '出租单'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={S} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {me.can_write && o.cancelable.includes(x.status) && (
              <ReasonButton
                label="取消订单"
                title="取消出租单"
                text={`取消「${x.task}」，占的卡会释放，不收费。${x.status === 'lock' ? '已锁定的要在首晚开始前取消。' : ''}`}
                need="取消原因"
                danger
                onOk={(r) => act(path('cancel'), { reason: r }, '订单已取消，资源已释放')}
              />
            )}
            {x.settlement && (
              <button className="btn" onClick={() => navigate(`/finance/settle?id=${x.settlement?.id}`)}>
                看结算单 {x.settlement.no}
              </button>
            )}
            {x.node && (
              <button className="btn" onClick={() => navigate(`/compute/usage?id=${x.node?.id}`)}>
                看节点
              </button>
            )}
            {me.can_write && x.status === 'accept' && (
              <>
                <span className="muted small">模拟需求方：</span>
                <ReasonButton
                  label="验收不通过"
                  title="模拟需求方验收不通过"
                  text={`需求方对结果有异议：同一节点同一时段免费补跑一晚（最多 ${o.max_rework} 次），补跑完再验收。`}
                  need="哪里不满意"
                  onOk={(r) => act(path('accept'), { ok: false, reason: r }, '已安排免费补跑一晚')}
                />
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => act(path('accept'), { ok: true }, '验收通过，月底出账')}
                >
                  验收通过
                </button>
              </>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && ['list', 'match'].includes(x.status) && (
              <button className={`btn${x.status === 'list' ? ' primary' : ''}`} onClick={() => setMatching(true)}>
                {x.status === 'list' ? '手动撮合' : '改撮合'}
              </button>
            )}
            {me.can_write && x.status === 'match' && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act(path('lock'), {}, '资源已锁定，首晚到点自动开跑')}
              >
                锁定资源
              </button>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x && !d.error && <Loading />}
      {x && (
        <>
          <Section
            title="走到哪一步"
            extra={
              due && (
                <span className={`small ${due.over ? 'danger-text' : 'muted'}`}>
                  {x.status === 'match' ? `锁定时限 ${due.text}` : `自动验收 ${due.text}`}
                </span>
              )
            }
          >
            <FlowStrip
              stages={stages}
              current={x.status === 'cancel' ? (x.locked_at ? 'lock' : x.matched_at ? 'match' : 'list') : x.stage}
              failed={x.status === 'cancel'}
            />
          </Section>
          <Section title="订单">
            <KV
              items={{
                单号: <span className="mono">{x.no}</span>,
                需求方: `${x.tenant}（${x.tenant_kind}）`,
                任务类型: x.kind,
                需要: `${x.gpu} × ${x.cards} 卡，每晚 ${x.hours} 小时，共 ${x.nights.length - x.rework_nights.length} 晚（${x.planned} 卡时）`,
                出价: `¥${x.price} / 卡时`,
                首晚: `${x.start_date} 早上结束的那晚`,
                撮合到: x.node ? `${x.node.name}（${x.node.code}）` : '还没撮合',
                每晚时段: x.window ?? '—',
                ...(x.cancel_reason ? { 取消原因: x.cancel_reason } : {}),
              }}
            />
          </Section>
          {x.runs.length > 0 && (
            <Section title="执行进度" extra={<span className="muted small">每晚跑完第二天出进度（按晚补到昨天）</span>}>
              <div style={{ marginBottom: 12 }}>
                <Meter
                  value={x.runs.filter((r) => !r.rework).length}
                  max={x.nights.length - x.rework_nights.length}
                  text={`${x.runs.filter((r) => !r.rework).length} / ${x.nights.length - x.rework_nights.length} 晚`}
                />
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>那晚</th>
                    <th>时段</th>
                    <th className="r">计划卡时</th>
                    <th className="r">实际</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {x.runs.map((r) => (
                    <tr key={r.night}>
                      <td className="nowrap">{r.night.slice(5)}</td>
                      <td className="mono">{r.window}</td>
                      <td className="r">{r.plan}</td>
                      <td className="r">{r.got}</td>
                      <td>
                        {r.rework && <Tag tone="soft">免费补跑</Tag>}
                        {r.got < r.plan && <Tag tone="danger">让路 {r.plan - r.got} 卡时</Tag>}
                        {!r.rework && r.got === r.plan && <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section title="结算">
            <KV
              items={{
                计费卡时: x.done_nights
                  ? `${x.card_hours} 卡时${x.lost ? `（让路 ${x.lost} 卡时不收费）` : ''}`
                  : '还没跑',
                ...(x.comp
                  ? { 抢占补偿: `- ${yuan(x.comp)}（让出的卡时原价 × ${Math.round(x.comp_rate * 100)}%）` }
                  : {}),
                应收: x.done_nights ? (
                  <>
                    <b>{yuan(x.amount)}</b>
                    {x.status === 'run' && <span className="muted small">（已跑的部分，跑完验收后定）</span>}
                  </>
                ) : (
                  `约 ${yuan(x.planned_amount)}（按计划卡时）`
                ),
                收入归属: x.node
                  ? x.node.kind === 'edge'
                    ? `边缘盒子 SN ${x.node.device_sn}，资产方 ${x.node.owner}：按设备汇总进当月资产方分润（设备模块出分润单）`
                    : '机房 GPU 平台自有，全额归平台'
                  : '撮合后确定',
                出账: x.settlement
                  ? `${x.period} 应收结算单 ${x.settlement.no}`
                  : x.accepted_at
                    ? `${x.period} 月底按需求方合成应收结算单`
                    : '验收通过后，月底按需求方合成应收结算单',
              }}
            />
          </Section>
          {['list', 'match'].includes(x.status) && <Candidates id={x.id} />}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, (t) => dt(t))} />
          </Section>
        </>
      )}
      {x && matching && (
        <Match
          x={x}
          onClose={() => setMatching(false)}
          onOk={(nodeId) => act(path('match'), { node_id: nodeId }, '撮合成功，等需求方确认后锁定')}
        />
      )}
    </Sheet>
  );
}

function CandTable({ rows }: { rows: Cand[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>节点</th>
          <th>能不能接</th>
          <th>每晚时段</th>
          <th className="r">底价</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.node_id}>
            <td>
              <span className="cell-title">{c.node}</span>
              <span className="cell-sub mono">{c.code}</span>
            </td>
            <td>
              {c.ok ? (
                <Tag tone="ok">能接 · 余 {c.spare} 卡</Tag>
              ) : (
                <span className="small danger-text">{c.why.join('；')}</span>
              )}
            </td>
            <td className="mono nowrap">{c.window ?? '—'}</td>
            <td className="r">{c.floor}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Candidates({ id }: { id: number }) {
  const c = useLoad(() => api<Cand[]>(`/api/compute/rentals/${id}/candidates`), [id]);
  return (
    <Section
      title="同型号节点能不能接"
      extra={<span className="muted small">按留出的余量、窗口里社区负载从低到高排</span>}
    >
      {c.error && <LoadError error={c.error} onRetry={c.reload} />}
      {!c.data && !c.error && <Loading />}
      {c.data && (c.data.length ? <CandTable rows={c.data} /> : <p className="muted">平台没有这种显卡</p>)}
    </Section>
  );
}

function Match({ x, onClose, onOk }: { x: Rental; onClose: () => void; onOk: (nodeId: number) => Promise<unknown> }) {
  const c = useLoad(() => api<Cand[]>(`/api/compute/rentals/${x.id}/candidates`), [x.id]);
  const fit = (c.data ?? []).filter((n) => n.ok && n.node_id !== x.node?.id);
  const [pick, setPick] = useState<number | null>(null);
  const sel = pick ?? fit[0]?.node_id ?? null;
  return (
    <Modal
      title={x.status === 'list' ? '手动撮合' : '改撮合到别的节点'}
      onClose={onClose}
      width={600}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!sel}
            onClick={async () => {
              if (sel && (await onOk(sel)) !== undefined) close();
            }}
          >
            撮合
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="sub">
          需要 {spec(x)}，出价 ¥{x.price}/卡时。只能撮合到显卡型号一致、出价不低于底价、每晚夜里有连续 {x.hours}{' '}
          小时空出 {x.cards} 张卡（给社区留够保底后）的节点。
        </div>
        {!c.data && !c.error && <Loading />}
        {c.error && <LoadError error={c.error} onRetry={c.reload} />}
        {c.data &&
          (fit.length ? (
            <Field label="选节点" required htmlFor="im-node">
              <select
                id="im-node"
                className="select"
                value={sel ?? ''}
                onChange={(e) => setPick(Number(e.target.value))}
              >
                {fit.map((n) => (
                  <option key={n.node_id} value={n.node_id}>
                    {n.node} · 每晚 {n.window} · 余 {n.spare} 卡 · 底价 {n.floor}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <div className="notice-bar danger">
              没有能接的节点：看下面每台为什么不行，可以和需求方商量改出价、卡数或时长。
            </div>
          ))}
        {c.data?.some((n) => !n.ok) && <CandTable rows={c.data.filter((n) => !n.ok)} />}
      </div>
    </Modal>
  );
}

interface DemandBody {
  tenant: string;
  tenant_kind: string;
  task: string;
  kind: string;
  gpu: string;
  cards: number;
  hours: number;
  nights: number;
  price: number;
  start_date: string;
}

function NewDemand({
  o,
  onClose,
  onOk,
}: {
  o: ComputeOptions;
  onClose: () => void;
  onOk: (b: DemandBody) => Promise<void>;
}) {
  // 默认后天早上结束的那晚（明晚 22 点起），给撮合、锁定留一天
  const first = new Date(`${o.today}T12:00:00+08:00`);
  first.setDate(first.getDate() + 2);
  const [f, setF] = useState({
    tenant: '',
    tenant_kind: o.tenant_kinds[0],
    task: '',
    kind: o.task_kinds[0],
    gpu: 'RTX 4090 24G',
    cards: '2',
    hours: '5',
    nights: '2',
    price: '1.6',
    start_date: first.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }),
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = f.tenant.trim() && f.task.trim() && Number(f.cards) > 0 && Number(f.hours) > 0 && Number(f.price) > 0;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  const floor = o.gpus[f.gpu]?.floor ?? 0;
  const ch = Number(f.cards) * Number(f.hours) * Number(f.nights) || 0;
  return (
    <Modal
      title="代录需求"
      onClose={onClose}
      width={600}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              setErr('');
              try {
                await onOk({
                  ...f,
                  tenant: f.tenant.trim(),
                  task: f.task.trim(),
                  cards: Number(f.cards),
                  hours: Number(f.hours),
                  nights: Number(f.nights),
                  price: Number(f.price),
                });
                close();
              } catch (e) {
                setErr(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            挂单
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="需求方" required htmlFor="nd-b">
          <input id="nd-b" className="input" value={f.tenant} onChange={set('tenant')} />
        </Field>
        <Field label="需求方类型" required htmlFor="nd-bk">
          <select id="nd-bk" className="select" value={f.tenant_kind} onChange={set('tenant_kind')}>
            {o.tenant_kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="任务说明" required full htmlFor="nd-t">
          <input id="nd-t" className="input" value={f.task} onChange={set('task')} />
        </Field>
        <Field label="任务类型" required htmlFor="nd-k">
          <select id="nd-k" className="select" value={f.kind} onChange={set('kind')}>
            {o.task_kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="显卡" required htmlFor="nd-g" help={`底价 ¥${floor} / 卡时`}>
          <select id="nd-g" className="select" value={f.gpu} onChange={set('gpu')}>
            {Object.keys(o.gpus).map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label="卡数" required htmlFor="nd-c" help="一单只放在一台机器上">
          <input id="nd-c" className="input" inputMode="numeric" value={f.cards} onChange={set('cards')} />
        </Field>
        <Field
          label="每晚时长（小时）"
          required
          htmlFor="nd-h"
          help={`夜里 22 点到 8 点，最多 ${o.night.to - o.night.from} 小时`}
        >
          <input id="nd-h" className="input" inputMode="numeric" value={f.hours} onChange={set('hours')} />
        </Field>
        <Field label="连续几晚" required htmlFor="nd-n" help={`最多 ${o.max_nights} 晚`}>
          <input id="nd-n" className="input" inputMode="numeric" value={f.nights} onChange={set('nights')} />
        </Field>
        <Field label="首晚（那天早上结束）" required htmlFor="nd-d" help="最早明天早上结束的那晚（今晚 22 点起）">
          <input id="nd-d" className="input" type="date" value={f.start_date} onChange={set('start_date')} />
        </Field>
        <Field
          label="出价（元 / 卡时）"
          required
          htmlFor="nd-p"
          help={
            Number(f.price) && Number(f.price) < floor
              ? `低于底价 ¥${floor}，撮合不上`
              : `预计 ${ch} 卡时 · ${yuan(ch * Number(f.price || 0))}`
          }
        >
          <input id="nd-p" className="input" inputMode="decimal" value={f.price} onChange={set('price')} />
        </Field>
      </div>
      {err && <div className="notice-bar danger mt">{err}</div>}
    </Modal>
  );
}
