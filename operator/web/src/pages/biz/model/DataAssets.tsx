import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, Status, Timeline, yuan as yuanShort } from '../kit';
import { type Ev, FormButton, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { MdOptions } from './ModelRelease';

interface AssetOptions {
  status: Record<string, string>;
  stages: string[];
  stage_names: Record<string, string>;
  owners: Record<string, string>;
  owner_ok: string[];
  purposes: Record<string, string>;
  accounts: Record<string, string>;
  bases: Record<string, string>;
  cost_kinds: Record<string, string>;
  labor_rate: number;
  storage_monthly: number;
  label_price: Record<string, number>;
  life_months: number;
  sale_units: number;
  moves: Record<string, string>;
  products: { id: number; name: string; status: string }[];
}

type Opts = MdOptions & { asset: AssetOptions; product: { status: Record<string, string> } };

interface Row {
  id: number;
  no: string;
  name: string;
  desc: string;
  base: string;
  base_name: string;
  volume: number;
  volume_text: string;
  since: string | null;
  owner: string;
  owner_name: string;
  owner_note: string;
  purpose: string;
  account: string;
  status: string;
  cost: number;
  book_amount: number;
  net: number;
  product_id: number | null;
  product: string;
  product_status: string;
  booked_at: string | null;
  created_at: string;
}

interface Detail extends Row {
  compliance_note: string;
  manual: { kind: string; amount: number; note: string; at: string; by: string }[];
  cost_lines: { kind: string; name: string; amount: number; note: string }[];
  cost_now: number | null;
  book_block: string[];
  months_held: number;
  monthly: number | null;
  per_unit: number | null;
  moves: { id: number; period: string; kind: string; amount: number; note: string; at: string }[];
  events: Ev[];
}

interface Stats {
  total: number;
  booked: number;
  book: number;
  net: Record<string, number>;
  net_total: number;
}

const TONES = {
  inventory: 'soft',
  rights: 'warn',
  compliance: 'warn',
  cost: 'solid',
  booked: 'ok',
  later: 'ok',
} as const;

/** 记账金额：保留两位小数；short 时 ≥10 万显示「万」 */
const yuan = (v: number, short = false) =>
  short && Math.abs(v) >= 100000
    ? yuanShort(v, true)
    : `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const isBooked = (r: Row) => ['booked', 'later'].includes(r.status);

/** 数据资产入表：盘点平台的数据资源，确权、合规评估后按实际归集的成本记进资产负债表，之后每月摊销 / 随销售结转。 */
export default function DataAssets() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const opts = useLoad(() => api<Opts>('/api/md/options'));
  const list = useLoad(() => api<{ rows: Row[]; stats: Stats }>('/api/md/assets'));
  const [adding, setAdding] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data.asset;
  const { rows, stats } = list.data;
  const S = statusMap(o.status, TONES);
  const ia = o.accounts.self;
  const inv = o.accounts.sale;
  return (
    <>
      <ListPage
        title="数据资产入表"
        live
        sub="按财政部《企业数据资源相关会计处理暂行规定》：自用的记无形资产、对外出售的记存货；入账金额是实际归集的成本，不按评估价"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              列入资源目录
            </button>
          )
        }
        stages={stagesOf(o.stage_names, o.stages)}
        stageOf={(r) => r.status}
        flowTitle="入表流程"
        stats={[
          { label: '数据资源', value: stats.total, unit: '项', foot: `已入表 ${stats.booked} 项` },
          { label: '入账金额', value: yuan(stats.book, true), foot: '入表那一刻归集的成本合计' },
          {
            label: `${ia} · 数据资源`,
            value: yuan(stats.net[ia] ?? 0, true),
            foot: `账面净值 · ${o.life_months / 12} 年直线摊销`,
          },
          {
            label: `${inv} · 数据资源`,
            value: yuan(stats.net[inv] ?? 0, true),
            foot: `账面净值 · 每出账一个订阅月结转 1/${o.sale_units}`,
          },
        ]}
        before={
          <Card title="入表要满足的条件">
            <KV
              items={{
                确权: `平台有持有权、使用权或经营权（${o.owner_ok.map((k) => o.owners[k].replace(/（.*）/, '')).join('、')}）；只代管的不能入表`,
                合规: '来源合法、有居民授权或法定依据，合规写意见；对外出售的要挂一个已过合规审查的数据产品',
                能带来收益: '自用能降本增效；对外出售的，挂钩的数据产品要已上架',
                成本能可靠计量: `存储、算力、标注按平台真实记录数算；人工要有工时单（¥${o.labor_rate} / 小时），外购按发票`,
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'ia', label: ia, filter: (r: Row) => r.account === ia },
          { value: 'inv', label: inv, filter: (r: Row) => r.account === inv },
        ]}
        search={(r) => `${r.no} ${r.name} ${r.owner_name} ${r.product}`}
        searchHint="搜数据资源、挂钩产品"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '数据资源',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.volume_text} 条 · {r.base_name}
                </span>
              </>
            ),
          },
          {
            title: '权属',
            render: (r) =>
              r.owner ? <span className="sub">{r.owner_name}</span> : <span className="muted">待确权</span>,
          },
          {
            title: '科目',
            render: (r) => (
              <>
                <span className="cell-title">{r.account}</span>
                {r.product && <span className="cell-sub">挂 {r.product}</span>}
              </>
            ),
            nowrap: true,
          },
          {
            title: '归集成本',
            render: (r) => (
              <>
                <span className="cell-title num">{yuan(r.cost)}</span>
                <span className="cell-sub">{isBooked(r) ? '入账金额' : '截至今天'}</span>
              </>
            ),
            align: 'r',
            nowrap: true,
          },
          {
            title: '账面净值',
            render: (r) => (isBooked(r) ? yuan(r.net) : <span className="muted">—</span>),
            align: 'r',
            nowrap: true,
          },
          { title: '状态', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && <AssetSheet id={open} o={opts.data} onClose={() => setOpen(null)} changed={list.reload} />}
      {adding && (
        <AddModal
          o={o}
          onClose={() => setAdding(false)}
          onDone={(id) => {
            list.reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

function AssetSheet({ id, o, onClose, changed }: { id: number; o: Opts; onClose: () => void; changed: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/md/assets/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const a = o.asset;
  const x = d.data;
  const base = `/api/md/assets/${id}`;
  const w = me.can_write;
  const booked = x ? isBooked(x) : false;
  const ia = x?.account === a.accounts.self;
  return (
    <Sheet
      title={x?.name ?? '数据资源'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(a.status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {w && x.status === 'rights' && (
              <ReasonButton
                label="确权不通过"
                title="确权不通过，退回补材料"
                text="退回资源盘点，补齐权属依据后重新提交。"
                need="退回原因"
                danger
                onOk={(note) => act(`${base}/back`, { note }, '已退回')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {w && x.status === 'inventory' && (
              <FormButton
                label="提交确权材料"
                title="提交确权材料"
                primary
                fields={[
                  { key: 'owner', label: '权属类型', type: 'select', options: Object.entries(a.owners) },
                  { key: 'note', label: '权属依据（协议条款、授权条款等）', type: 'textarea' },
                ]}
                onOk={(v) => act(`${base}/rights`, v, '已提交确权')}
              />
            )}
            {w && x.status === 'rights' && (
              <button className="btn primary" onClick={() => act(`${base}/confirm`, {}, '权属已确认')}>
                权属确认
              </button>
            )}
            {w && ['compliance', 'cost'].includes(x.status) && (
              <FormButton
                label="归集成本"
                title="手工归集成本"
                fields={[
                  {
                    key: 'kind',
                    label: '类型',
                    type: 'select',
                    options: [
                      ['labor', `人工（工时单，¥${a.labor_rate} / 小时）`],
                      ['purchase', '外购 / 采集（发票）'],
                    ],
                  },
                  { key: 'hours', label: '工时（小时，人工填）', type: 'number' },
                  { key: 'amount', label: '金额（元，外购填）', type: 'number' },
                  { key: 'ref', label: '工时单号 / 发票号' },
                  { key: 'note', label: '说明' },
                ]}
                hint="存储、算力、标注按平台真实记录数自动算，这里只归集人工和外购。"
                onOk={(v) =>
                  act(`${base}/cost`, { ...v, hours: Number(v.hours) || 0, amount: Number(v.amount) || 0 }, '已归集')
                }
              />
            )}
            {w && x.status === 'compliance' && (
              <FormButton
                label="合规评估通过"
                title="合规评估通过"
                primary
                fields={[{ key: 'note', label: '合规评估意见', type: 'textarea' }]}
                hint={
                  x.purpose === 'sale' ? '对外出售的，系统会核对挂钩的数据产品已过合规审查。' : '确认来源合法、有授权。'
                }
                onOk={(v) => act(`${base}/compliance`, v, '合规评估通过，进入成本计量')}
              />
            )}
            {w && x.status === 'cost' && (
              <button className="btn primary" onClick={() => act(`${base}/book`, {}, '已入表')}>
                成本归集完成，入表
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
            <FlowStrip stages={stagesOf(a.stage_names, a.stages)} current={x.status} />
            {x.book_block.length > 0 && <div className="notice-bar mt">还不能入表：{x.book_block.join('；')}</div>}
            {x.status === 'cost' && !x.book_block.length && (
              <div className="notice-bar mt">成本已能可靠计量，可以入表（按此刻归集的成本入账）</div>
            )}
            {x.status === 'rights' && !a.owner_ok.includes(x.owner) && (
              <div className="notice-bar mt danger">{a.owners[x.owner]}：平台没有持有权或使用权，不能确权入表</div>
            )}
          </Section>
          <Section title="资源信息">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                内容: x.desc,
                数据来源: x.base_name,
                规模: `${x.volume.toLocaleString('zh-CN')} 条${x.since ? `（${x.since} 起）` : ''}`,
                权属: x.owner ? (
                  <>
                    {x.owner_name}
                    <span className="muted small">（{x.owner_note}）</span>
                  </>
                ) : (
                  <span className="muted">还没提交确权材料</span>
                ),
                持有目的: `${a.purposes[x.purpose]} → ${x.account} · 数据资源`,
                ...(x.product_id
                  ? {
                      挂钩数据产品: (
                        <button className="link" onClick={() => navigate(`/data/products?id=${x.product_id}`)}>
                          {x.product}（{o.product.status[x.product_status]}）
                        </button>
                      ),
                    }
                  : {}),
                ...(x.compliance_note ? { 合规意见: x.compliance_note } : {}),
              }}
            />
          </Section>
          <Section
            title={booked ? '入账成本构成' : '成本归集（截至今天）'}
            extra={<b className="num">{yuan(x.cost)}</b>}
          >
            <div className="stack">
              {x.cost_lines.map((c) => (
                <div key={`${c.kind}-${c.note}`}>
                  <div className="row">
                    <span style={{ width: 84 }} className="sub">
                      {c.name}
                    </span>
                    <div className="grow">
                      <Meter value={c.amount} max={x.cost || 1} text={yuan(c.amount)} />
                    </div>
                  </div>
                  <div className="muted small" style={{ marginLeft: 84 }}>
                    {c.note}
                  </div>
                </div>
              ))}
            </div>
            <p className="muted small mt">
              {booked
                ? `入表时冻结；按今天的口径重算是 ${yuan(x.cost_now ?? 0)}，不改入账金额。`
                : `存储按月费 ¥${a.storage_monthly.toLocaleString('zh-CN')} × 占用比例 × 持有月数分摊，算力按清洗 + 向量化的 Token × 模型成本价，标注按真实件数 × 单价；人工、外购手工归集。`}
            </p>
          </Section>
          {booked && (
            <Section title="后续计量" extra={<span className="muted small">每月底系统自动做</span>}>
              <KV
                items={
                  ia
                    ? {
                        计量方式: `${a.life_months} 个月直线摊销，入表当月开始`,
                        月摊销额: yuan(x.monthly ?? 0),
                        入账金额: yuan(x.book_amount),
                        账面净值: yuan(x.net),
                      }
                    : {
                        计量方式: `随「${x.product}」订阅出账结转，每个订阅月结转 1/${a.sale_units}；产品下架剩余全额计提减值`,
                        每订阅月结转: yuan(x.per_unit ?? 0),
                        入账金额: yuan(x.book_amount),
                        账面净值: yuan(x.net),
                      }
                }
              />
              {x.moves.length > 0 && (
                <div className="table-wrap mt">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>账期</th>
                        <th>类型</th>
                        <th className="r">金额</th>
                        <th>说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      {x.moves.map((m) => (
                        <tr key={m.id}>
                          <td className="num nowrap">{m.period}</td>
                          <td className="nowrap">{a.moves[m.kind]}</td>
                          <td className="r num nowrap">{m.kind === 'book' ? yuan(m.amount) : `-${yuan(m.amount)}`}</td>
                          <td className="sub">{m.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}

function AddModal({ o, onClose, onDone }: { o: AssetOptions; onClose: () => void; onDone: (id: number) => void }) {
  const { act } = useAct(() => undefined);
  const [v, setV] = useState({ name: '', desc: '', base: 'orders', ext: '', purpose: 'self', product: '' });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal
      title="列入数据资源目录"
      width={520}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!v.name.trim()}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/md/assets',
                {
                  name: v.name,
                  desc: v.desc,
                  base: v.base,
                  ext_volume: Number(v.ext) || 0,
                  purpose: v.purpose,
                  product_id: v.product ? Number(v.product) : null,
                },
                '已列入目录',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            列入
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="资源名称" required full>
          <input className="input" value={v.name} onChange={set('name')} />
        </Field>
        <Field label="内容说明" full>
          <input className="input" value={v.desc} onChange={set('desc')} />
        </Field>
        <Field label="数据来源" help="规模和成本按这张表的真实记录数算">
          <select className="select" value={v.base} onChange={set('base')}>
            {Object.entries(o.bases).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        {v.base === 'external' ? (
          <Field label="登记规模（条）" required>
            <input
              className="input"
              inputMode="numeric"
              value={v.ext}
              onChange={(e) => setV({ ...v, ext: e.target.value.replace(/\D/g, '').slice(0, 10) })}
            />
          </Field>
        ) : (
          <div />
        )}
        <Field label="持有目的">
          <select className="select" value={v.purpose} onChange={set('purpose')}>
            {Object.entries(o.purposes).map(([k, n]) => (
              <option key={k} value={k}>
                {n} → {o.accounts[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="挂钩数据产品" help={v.purpose === 'sale' ? '对外出售的必须挂一个' : '可不选'}>
          <select className="select" value={v.product} onChange={set('product')}>
            <option value="">不挂</option>
            {o.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}
