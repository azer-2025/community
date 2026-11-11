import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, Tag, Timeline, type Tone, yuan } from '../kit';
import { type Ev, pct, statusMap, timeline, useAct } from '../live';
import type { DeviceOptions, ProjectRow } from './shared';

interface Owner {
  code: string;
  name: string;
  kind: string;
  projects: number;
  deployed: number;
  online: number | null;
  api: string;
  last: { bill_id: number; period: string; amount: number; status: string } | null;
}
interface Data {
  rows: ProjectRow[];
  owners: Owner[];
  last_period: string;
}
interface Detail extends ProjectRow {
  events: Ev[];
  gap_blocks: boolean;
  pushes: { case: string; api: string; since: string | null; note: string }[];
}

const TONES = { sign: 'soft', debug: 'solid', deploy: 'solid', reconcile: 'warn', settle: 'ok' } as const;
const API_TONE: Record<string, Tone> = { ok: 'ok', slow: 'warn', down: 'danger', none: 'dim' };
const BILL_TONE: Record<string, Tone> = {
  calc: 'soft',
  confirm: 'warn',
  dispute: 'danger',
  settling: 'solid',
  paid: 'ok',
};

/** 资产方对接：设备是资产方出钱投的、平台运营；签约定分成比例，接口联调通过才投放，每月按设备服务费对账、分成。 */
export default function AssetOwners() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<DeviceOptions>('/api/devices/options'));
  const data = useLoad(() => api<Data>('/api/devices/projects'));
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || data.error) return <LoadError error={opts.error || data.error} onRetry={data.reload} />;
  if (!opts.data || !data.data) return <Loading />;
  const o = opts.data;
  const { rows, owners, last_period } = data.data;
  const S = statusMap(o.asset_flow_status, TONES);
  const stages: Stage[] = Object.entries(o.asset_stages).map(([value, label]) => ({ value, label }));
  const lastOwners = owners.filter((w) => w.last?.period === last_period);
  return (
    <>
      <ListPage
        live
        title="资产方对接"
        sub={`设备由资产方出资投放、平台运营；签约定分成比例，三类接口联调通过才能投放；每月按设备服务费（${o.fee_basis}）、边缘盒子闲时出租收入 × 协议比例出资产方分润单，对方确认即对账完成，进财务结算；接口中断没补推的，分润单发不出去`}
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 新签投放协议
            </button>
          )
        }
        stages={stages}
        stageOf={(x) => x.flow}
        flowTitle="对接流程"
        stats={[
          { label: '资产方', value: owners.length, unit: '家', foot: `${rows.length} 个投放项目` },
          {
            label: '已投放设备',
            value: rows.reduce((s, x) => s + x.deployed, 0).toLocaleString('zh-CN'),
            unit: '台',
            foot: `在网 ${rows.reduce((s, x) => s + x.in_service, 0).toLocaleString('zh-CN')} 台`,
          },
          {
            label: `${Number(last_period.slice(5))} 月应分成`,
            value: yuan(lastOwners.reduce((s, w) => s + (w.last?.amount ?? 0), 0)),
            foot: '设备服务费、边缘盒子出租收入 × 协议比例',
          },
          {
            label: '接口异常',
            value: rows.filter((x) => ['slow', 'down'].includes(x.api)).length,
            unit: '个',
            foot: `中断 ${rows.filter((x) => x.api === 'down').length} 个，没补推前对不了账`,
          },
        ]}
        before={
          <Card title="按资产方汇总" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>资产方</th>
                    <th>类型</th>
                    <th className="r">项目</th>
                    <th className="r">投放设备</th>
                    <th>在线率</th>
                    <th className="r">{Number(last_period.slice(5))} 月应分成</th>
                    <th>分润单</th>
                    <th>接口</th>
                  </tr>
                </thead>
                <tbody>
                  {owners.map((w) => (
                    <tr key={w.code}>
                      <td className="cell-title">{w.name}</td>
                      <td>{w.kind}</td>
                      <td className="r num">{w.projects}</td>
                      <td className="r num">{w.deployed}</td>
                      <td>{w.online != null ? <Meter value={w.online} /> : <span className="muted">—</span>}</td>
                      <td className="r">
                        {w.last?.period === last_period ? (
                          <b>{yuan(w.last.amount)}</b>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {w.last?.period === last_period ? (
                          <button
                            className="link small"
                            onClick={() => navigate(`/finance/profit?id=${w.last?.bill_id}`)}
                          >
                            <Tag tone={BILL_TONE[w.last.status]}>{o.bill_status[w.last.status]}</Tag>
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <Tag tone={API_TONE[w.api]}>{o.asset_api[w.api]}</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...owners.map((w) => ({ value: w.code, label: w.kind, filter: (x: ProjectRow) => x.owner === w.code })),
        ]}
        search={(x) => `${x.no} ${x.owner_name} ${x.name} ${x.community_names.join(' ')}`}
        searchHint="搜资产方、项目、小区"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '投放项目',
            render: (x) => (
              <>
                <span className="cell-title">{x.name}</span>
                <span className="cell-sub">
                  <span className="mono">{x.no}</span> · {x.owner_name}
                </span>
              </>
            ),
          },
          {
            title: '投放进度',
            render: (x) => <Meter value={x.deployed} max={x.planned} text={`${x.deployed}/${x.planned}`} />,
          },
          { title: '在线率', render: (x) => pct(x.online), align: 'r' },
          { title: '分成比例', render: (x) => `${Math.round(x.share * 100)}%`, align: 'r' },
          {
            title: '上月应分',
            render: (x) => (x.last?.period === last_period ? <b>{yuan(x.last.amount)}</b> : '—'),
            align: 'r',
            nowrap: true,
          },
          { title: '接口', render: (x) => <Tag tone={API_TONE[x.api]}>{o.asset_api[x.api]}</Tag>, nowrap: true },
          { title: '状态', render: (x) => <Status map={S} value={x.flow} />, nowrap: true },
        ]}
      />
      {open && <ProjectSheet id={open} o={o} onClose={() => setOpen(null)} changed={data.reload} />}
      {creating && (
        <NewProject
          o={o}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            data.reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

function ProjectSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: DeviceOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/devices/projects/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/devices/projects/${id}/${a}`;
  const stages: Stage[] = Object.entries(o.asset_stages).map(([value, label]) => ({ value, label }));
  const todo = x ? o.api_cases.filter((c) => !x.cases.includes(c)) : [];
  return (
    <Sheet
      title={x ? x.name : '投放项目'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.asset_flow_status, TONES)} value={x.flow} />}
      footer={(close) =>
        x && (
          <>
            {x.last && (
              <button className="btn" onClick={() => navigate(`/finance/profit?id=${x.last?.bill_id}`)}>
                看分润单
              </button>
            )}
            {x.deployed > 0 && (
              <button className="btn" onClick={() => navigate('/device/ledger')}>
                看设备台账
              </button>
            )}
            <div className="grow" />
            {me.can_write && ['slow', 'down'].includes(x.api) && (
              <>
                <span className="muted small">模拟：</span>
                <button className="btn" onClick={() => act(path('fix'), {}, '接口已恢复，缺的数据已补推')}>
                  资产方修好补推
                </button>
              </>
            )}
            {me.can_write && x.stage === 'debug' && todo.length > 0 && (
              <>
                <span className="muted small">模拟：</span>
                <button className="btn" onClick={() => act(path('case'), { case: todo[0] }, `${todo[0]}联调通过`)}>
                  资产方推送{todo[0]}测试数据
                </button>
              </>
            )}
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && ['slow', 'down'].includes(x.api) && (
              <button className="btn" onClick={() => act(path('urge'), {}, '已催资产方修接口')}>
                催修接口
              </button>
            )}
            {me.can_write && x.stage === 'sign' && (
              <button className="btn primary" onClick={() => act(path('debug'), {}, '已开始联调')}>
                开始接口联调
              </button>
            )}
            {me.can_write && x.stage === 'debug' && (
              <button
                className="btn primary"
                disabled={todo.length > 0}
                onClick={() => act(path('live'), {}, '已开始投放')}
              >
                联调通过，开始投放
              </button>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stages} current={x.flow} />
            {x.api === 'down' && (
              <div className="notice-bar danger mt">
                接口 {dt(x.api_since)} 起推送中断，中断期间的设备用量对不上；
                {x.gap_blocks ? '上月资产方分润单发不出去，要资产方补推后才能对账。' : '对账前要补推。'}
                {x.urged_at ? `（${dt(x.urged_at)} 已催）` : ''}
              </div>
            )}
            {x.api === 'slow' && (
              <div className="notice-bar mt">接口推送延迟（{dt(x.api_since)} 起），数据晚到但不缺。</div>
            )}
          </Section>
          <Section title="协议条款">
            <KV
              items={{
                资产方: `${x.owner_name}（${x.owner_kind}）`,
                项目编号: <span className="mono">{x.no}</span>,
                投放设备: x.type_names.join('、'),
                投放小区: x.community_names.join('、'),
                计划投放: `${x.planned} 台`,
                已投放: `${x.deployed} 台（在网 ${x.in_service}，离线 / 故障 ${x.down}）`,
                分成比例: `资产方 ${Math.round(x.share * 100)}%，平台 ${Math.round((1 - x.share) * 100)}%`,
                服务费口径: `每类设备月服务费 ÷ 当月天数 × ${o.fee_basis}的台·天`,
                对账周期: x.cycle,
                运维责任: '平台负责日常运维，质保内的硬件故障由资产方换新',
                协议期限: `${x.term_from} 至 ${x.term_to}`,
              }}
            />
          </Section>
          {x.stage !== 'sign' && (
            <Section title="接口联调" extra={<span className="muted small">三类都通过才能投放</span>}>
              <div className="row wrap">
                {o.api_cases.map((c) => (
                  <Tag key={c} tone={x.cases.includes(c) ? 'ok' : 'dim'}>
                    {c}
                    {x.cases.includes(c) ? ' 已通过' : ' 待联调'}
                  </Tag>
                ))}
              </div>
            </Section>
          )}
          {x.pushes.length > 0 && (
            <Section title="接口推送" extra={<span className="muted small">资产方推送的数据，对账按它核</span>}>
              <table className="table">
                <tbody>
                  {x.pushes.map((p) => (
                    <tr key={p.case}>
                      <td className="cell-title">{p.case}</td>
                      <td className="sub">{p.api === 'down' ? `${dt(p.since)} 起没有数据，等资产方补推` : p.note}</td>
                      <td className="r">
                        <Tag tone={API_TONE[p.api]}>{o.asset_api[p.api]}</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section title="对账单" extra={<span className="muted small">近 3 期资产方分润单里这个项目的行</span>}>
            {x.statements.length ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>月份</th>
                    <th>收入来源</th>
                    <th className="r">应分</th>
                    <th>分润单</th>
                  </tr>
                </thead>
                <tbody>
                  {x.statements.map((s) => (
                    <tr key={s.period}>
                      <td>{s.period}</td>
                      <td>
                        {s.lines.map((ln) => (
                          <div key={ln.kind} title={ln.note}>
                            {ln.name} <span className="muted small">{yuan(ln.amount)}</span>
                          </div>
                        ))}
                      </td>
                      <td className="r num">
                        <b>{yuan(s.amount)}</b>
                      </td>
                      <td>
                        <button className="link small" onClick={() => navigate(`/finance/profit?id=${s.bill_id}`)}>
                          {s.bill_no}
                        </button>{' '}
                        <Tag tone={BILL_TONE[s.status]}>{o.bill_status[s.status]}</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted small">还没有出过分润单（投放后按月在分润管理里算）。</p>
            )}
            {x.statements[0]?.lines.map((ln) => (
              <p key={ln.kind} className="muted small mt">
                {x.statements[0].period} {ln.name}：{ln.note}
              </p>
            ))}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}

function NewProject({ o, onClose, onDone }: { o: DeviceOptions; onClose: () => void; onDone: (id: number) => void }) {
  const owners = Object.entries(o.owners);
  const [owner, setOwner] = useState(owners[0][0]);
  const [name, setName] = useState('');
  const [types, setTypes] = useState<string[]>([]);
  const [cids, setCids] = useState<number[]>([]);
  const [planned, setPlanned] = useState('50');
  const [share, setShare] = useState('40');
  const [years, setYears] = useState('3');
  const { act } = useAct(() => {});
  const [lo, hi] = o.share_range;
  return (
    <Modal
      title="新签投放协议"
      width={560}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!name.trim() || !types.length || !cids.length}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/devices/projects',
                {
                  owner,
                  name,
                  types,
                  communities: cids,
                  planned: Number(planned),
                  share: Number(share) / 100,
                  years: Number(years),
                },
                '已签约',
              );
              if (r) onDone(r.id);
            }}
          >
            签约
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="资产方" required full htmlFor="np-o">
          <select id="np-o" className="select" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {owners.map(([k, w]) => (
              <option key={k} value={k}>
                {w.name}（{w.kind}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="项目名称" required full htmlFor="np-n">
          <input id="np-n" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="投放设备" required full>
          <MultiChips
            options={Object.entries(o.types).map(([k, t]) => ({ value: k, label: t.name }))}
            value={types}
            onChange={setTypes}
          />
        </Field>
        <Field label="投放小区" required full>
          <MultiChips
            options={o.communities.map((c) => ({ value: c.id, label: c.name }))}
            value={cids}
            onChange={setCids}
          />
        </Field>
        <Field label="计划台数" required htmlFor="np-p">
          <input
            id="np-p"
            className="input"
            type="number"
            value={planned}
            onChange={(e) => setPlanned(e.target.value)}
          />
        </Field>
        <Field label="资产方分成（%）" required htmlFor="np-s" help={`${lo * 100}%～${hi * 100}%，设备服务费的比例`}>
          <input id="np-s" className="input" type="number" value={share} onChange={(e) => setShare(e.target.value)} />
        </Field>
        <Field label="协议年限" required htmlFor="np-y">
          <input id="np-y" className="input" type="number" value={years} onChange={(e) => setYears(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
