import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { HBars } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, type StatusMap, Tag, Timeline, yuan } from '../kit';
import { type Ev, FormButton, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { MdOptions } from './ModelRelease';

export interface ProductOptions {
  status: Record<string, string>;
  stages: string[];
  stage_names: Record<string, string>;
  units: Record<string, string>;
  levels: Record<string, string>;
  level_names: Record<string, string>;
  bases: Record<string, { name: string; dataset: string; dims: Record<string, string> }>;
  k_min: number;
  reid_k: number;
  reid_dim: Record<string, string>;
  verify_days: number;
  cycles: Record<string, string>;
  subscriber_kinds: Record<string, string>;
  sub_status: Record<string, string>;
  categories: string[];
}

type Opts = MdOptions & { product: ProductOptions; asset: { status: Record<string, string> } };

interface Row {
  id: number;
  no: string;
  name: string;
  desc: string;
  base: string;
  base_name: string;
  unit: string;
  level: string;
  dims: string[];
  dim_names: string[];
  filter_text: string;
  sources: { dataset: string; name: string; fields: string[] }[];
  form: string;
  cycle: string;
  price: number;
  status: string;
  stage: string;
  stopped_at: string;
  opinion: string;
  subs: number;
  subscribers: string[];
  subs_total: number;
  last_revenue: number;
  verified: boolean | null;
  verified_at: string | null;
  listed_at: string | null;
  off_at: string | null;
  created_by: string;
  created_at: string;
}

interface Checks {
  ok: boolean;
  at: string;
  direct: { ok: boolean; fields: string[] };
  k: { ok: boolean; min: number; cell: string; cells: number; records: number; bar: number };
  reid: { ok: boolean; min: number; dim: string; bar: number };
}

interface Detail extends Row {
  legal_note: string;
  checks: Checks | Record<string, never>;
  verify_expire: string | null;
  records: number;
  matched: number;
  grants: {
    dataset: string;
    name: string;
    fields: string[];
    grant: { id: number; no: string; status: string; valid_to: string | null } | null;
  }[];
  legal_block: string[];
  list_block: string[];
  sub_rows: {
    id: number;
    subscriber: string;
    kind: string;
    start_on: string;
    end_on: string | null;
    status: string;
    end_reason: string;
  }[];
  bills: {
    id: number;
    period: string;
    subscriber: string;
    days: number;
    amount: number;
    settlement_id: number | null;
    settlement_no: string;
    settlement_status: string;
  }[];
  shares: { community: string; share: number }[];
  assets: { id: number; no: string; name: string; status: string; net: number }[];
  events: Ev[];
}

interface Stats {
  listed: number;
  subscribers: number;
  subs: number;
  last_period: string;
  last_revenue: number;
  reviewing: number;
}

const TONES = {
  design: 'soft',
  compliance: 'warn',
  desens: 'warn',
  listed: 'solid',
  subscribed: 'ok',
  off: 'dim',
} as const;
const LEVEL_TONES = { L1: 'ok', L2: 'solid', L3: 'warn' } as const;
const GRANT_TONES = {
  apply: 'soft',
  approve: 'warn',
  active: 'ok',
  review: 'solid',
  paused: 'danger',
  revoked: 'dim',
  rejected: 'dim',
} as const;
/** 授权还在走（没生效也没结束）的状态：这时不能再申请 */
const GRANT_OPEN = ['apply', 'approve', 'active', 'review', 'paused'];

const priceText = (r: Row, o: ProductOptions) =>
  r.price ? `${yuan(r.price)} / ${r.cycle === 'once' ? '次' : o.cycles[r.cycle].replace('按', '')}` : '待定';

/** 列表上的状态：上架后有在订的显示「有订阅」 */
const shown = (r: Row) => (r.status === 'listed' && r.subs ? 'subscribed' : r.status);

/** 数据产品：用脱敏聚合后的社区数据做成产品给政府、服务商、商户订阅。 */
export default function DataProducts() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const opts = useLoad(() => api<Opts>('/api/md/options'));
  const list = useLoad(() => api<{ rows: Row[]; stats: Stats }>('/api/md/products'));
  const [adding, setAdding] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data.product;
  const { rows, stats } = list.data;
  const S: StatusMap = { ...statusMap(o.status, TONES), subscribed: ['有订阅', 'ok'] };
  const L = statusMap(o.level_names, LEVEL_TONES);
  return (
    <>
      <ListPage
        title="数据产品"
        live
        sub="只卖聚合后的统计结果，不卖居民明细；上架前要有生效的数据授权、法务审查通过、用真实数据跑过脱敏验证"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              新建数据产品
            </button>
          )
        }
        stages={stagesOf(o.stage_names, o.stages)}
        stageOf={(r) => r.stage}
        flowTitle="数据产品流程"
        stats={[
          { label: '已上架', value: stats.listed, unit: '个', foot: `在订 ${stats.subs} 份` },
          { label: '订阅方', value: stats.subscribers, unit: '家', foot: '政府、服务商、物业、商户' },
          {
            label: `${Number(stats.last_period.slice(5))} 月订阅收入`,
            value: yuan(stats.last_revenue),
            foot: '按订阅天数折算，月底出应收结算单',
          },
          { label: '审查 / 验证中', value: stats.reviewing, unit: '个', foot: '合规审查、脱敏验证' },
        ]}
        before={
          <Card title="上架要过的三道关">
            <KV
              items={{
                合规审查: '用到的每类数据都有给这个产品的生效授权（授权审计里审批），不用直接标识；法务写意见',
                脱敏验证: `按统计口径用平台真实数据分组：每格至少 ${o.k_min} 人 / 单；攻击者再叠加一个常见背景信息后每格仍 ≥ ${o.reid_k}；结果 ${o.verify_days} 天内有效`,
                上架后: '订阅方只拿聚合结果；每晚的批量计算记进授权审计，授权被回收系统自动下架',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'sold', label: '有订阅', filter: (r: Row) => r.subs > 0 },
          { value: 'flow', label: '上架前', filter: (r: Row) => ['design', 'compliance', 'desens'].includes(r.status) },
          { value: 'off', label: '已下架', filter: (r: Row) => r.status === 'off' },
        ]}
        search={(r) => `${r.no} ${r.name} ${r.subscribers.join(' ')}`}
        searchHint="搜产品、订阅方"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '数据产品',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">{r.desc}</span>
              </>
            ),
          },
          {
            title: '来源 / 口径',
            render: (r) => (
              <>
                <span className="cell-title">{r.base_name}</span>
                <span className="cell-sub">
                  {o.units[r.unit]}
                  {r.dim_names.length > 0 && ` × ${r.dim_names.join('、')}`}
                  {r.filter_text && ` · ${r.filter_text}`}
                </span>
              </>
            ),
          },
          { title: '脱敏等级', render: (r) => <Status map={L} value={r.level} /> },
          { title: '形式', render: (r) => r.form, nowrap: true },
          { title: '价格', render: (r) => priceText(r, o), nowrap: true },
          { title: '在订', render: (r) => (r.subs ? `${r.subs} 家` : <span className="muted">—</span>), align: 'r' },
          { title: '状态', render: (r) => <Status map={S} value={shown(r)} /> },
        ]}
      />
      {open && <ProductSheet id={open} o={opts.data} onClose={() => setOpen(null)} changed={list.reload} />}
      {adding && (
        <AddModal
          o={opts.data}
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

function ProductSheet({ id, o, onClose, changed }: { id: number; o: Opts; onClose: () => void; changed: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/md/products/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [edit, setEdit] = useState(false);
  const p = o.product;
  const x = d.data;
  const base = `/api/md/products/${id}`;
  const w = me.can_write;
  const S: StatusMap = { ...statusMap(p.status, TONES), subscribed: ['有订阅', 'ok'] };
  const GS = statusMap(o.grant.status, GRANT_TONES);
  const lackGrant = x ? x.grants.some((g) => !g.grant || !GRANT_OPEN.includes(g.grant.status)) : false;
  const checks = x && 'ok' in x.checks ? (x.checks as Checks) : null;
  const block = x ? [...x.legal_block, ...x.list_block] : [];
  return (
    <Sheet
      title={x?.name ?? '数据产品'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={S} value={shown(x)} />}
      footer={(close) =>
        x && (
          <>
            {w && x.status === 'listed' && (
              <ReasonButton
                label="下架"
                title={`下架「${x.name}」`}
                text="下架后订阅方立即不能再取数，订阅到今天为止，本月按天折算出账。"
                need="下架原因"
                danger
                onOk={(note) => act(`${base}/off`, { note }, '已下架，已通知订阅方')}
              />
            )}
            {w && x.status === 'compliance' && (
              <ReasonButton
                label="不通过"
                title="合规审查不通过"
                text="退回设计，按意见修改后重新提交。"
                need="法务意见"
                danger
                onOk={(note) => act(`${base}/legal`, { ok: false, note }, '已退回设计')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {w && lackGrant && ['design', 'compliance', 'desens', 'listed'].includes(x.status) && (
              <button className="btn" onClick={() => act(`${base}/grants`, {}, '已提交授权申请，到授权审计审批')}>
                申请数据授权
              </button>
            )}
            {w && ['design', 'desens'].includes(x.status) && (
              <button className="btn" onClick={() => setEdit(true)}>
                调整口径 / 价格
              </button>
            )}
            {w && x.status === 'design' && (
              <button className="btn primary" onClick={() => act(`${base}/submit`, {}, '已提交合规审查')}>
                提交合规审查
              </button>
            )}
            {w && x.status === 'compliance' && (
              <FormButton
                label="合规审查通过"
                title="合规审查通过"
                primary
                fields={[{ key: 'note', label: '法务意见', type: 'textarea' }]}
                hint="通过前系统会核对：用到的每类数据都有生效授权并覆盖字段、不用直接标识。"
                onOk={(v) => act(`${base}/legal`, { ok: true, note: v.note }, '合规审查通过，转脱敏验证')}
              />
            )}
            {w && ['desens', 'listed'].includes(x.status) && (
              <button className="btn" onClick={() => act(`${base}/verify`, {}, '脱敏验证已跑完')}>
                {checks ? '重跑脱敏验证' : '跑脱敏验证'}
              </button>
            )}
            {w && x.status === 'desens' && (
              <button className="btn primary" onClick={() => act(`${base}/list`, {}, '已上架到合作方门户')}>
                上架
              </button>
            )}
            {w && x.status === 'listed' && (
              <FormButton
                label="模拟：有人订阅"
                title="模拟合作方在门户下单"
                primary
                fields={[
                  { key: 'subscriber', label: '订阅方' },
                  { key: 'kind', label: '类型', type: 'select', options: Object.entries(p.subscriber_kinds) },
                  { key: 'start', label: '从哪天开始', type: 'date', init: o.today },
                ]}
                hint={
                  x.cycle === 'once'
                    ? '一次性报告：交付即结束，当月出账。'
                    : '月底按当月订阅天数折算出账，生成应收结算单。'
                }
                onOk={(v) => act(`${base}/subscribe`, v, '已订阅')}
              />
            )}
            {w && x.status === 'off' && (
              <button className="btn primary" onClick={() => act(`${base}/reopen`, {}, '已重新提交合规审查')}>
                整改后重新提交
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
            <FlowStrip stages={stagesOf(p.stage_names, p.stages)} current={x.stage} failed={x.status === 'off'} />
            {x.opinion && (
              <div className={`notice-bar mt${x.status === 'off' ? ' danger' : ''}`}>
                {x.status === 'off' ? '下架原因' : '退回意见'}：{x.opinion}
              </div>
            )}
            {block.length > 0 && (
              <div className="notice-bar mt">
                {x.status === 'compliance' ? '还不能通过合规审查' : '还不能上架'}：{block.join('；')}
              </div>
            )}
            {x.status === 'desens' && !block.length && <div className="notice-bar mt">三道关都过了，可以上架</div>}
          </Section>
          <Section title="产品信息">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                说明: x.desc,
                基础数据: `${x.base_name}${x.filter_text ? `（${x.filter_text}）` : ''} · 现有 ${x.matched.toLocaleString('zh-CN')} 条`,
                统计口径: `${p.units[x.unit]}${x.dim_names.length ? ` × ${x.dim_names.join('、')}` : ''}`,
                脱敏等级: <Status map={statusMap(p.level_names, LEVEL_TONES)} value={x.level} />,
                交付形式: x.form,
                价格: priceText(x, p),
                '立项 / 上架': `${x.created_by} ${dt(x.created_at)}${x.listed_at ? ` / ${dt(x.listed_at)}` : ''}`,
              }}
            />
          </Section>
          <Section
            title="数据授权"
            extra={<span className="muted small">合规审查要每类数据都有给这个产品的生效授权</span>}
          >
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>数据</th>
                    <th>用到的字段</th>
                    <th>授权</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {x.grants.map((g) => (
                    <tr key={g.dataset}>
                      <td>{g.name}</td>
                      <td className="sub">{g.fields.join('、')}</td>
                      <td className="nowrap">
                        {g.grant ? (
                          <>
                            <span className="mono small">{g.grant.no}</span>{' '}
                            {g.grant.valid_to && <span className="muted small">至 {g.grant.valid_to}</span>}
                          </>
                        ) : (
                          <span className="muted">没有申请</span>
                        )}
                      </td>
                      <td className="r">
                        {g.grant ? (
                          <button className="link small" onClick={() => navigate(`/model/audit?id=${g.grant?.id}`)}>
                            <Status map={GS} value={g.grant.status} />
                          </button>
                        ) : (
                          <Tag tone="danger">缺授权</Tag>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {x.legal_note && <p className="small mt">法务意见：{x.legal_note}</p>}
          </Section>
          <Section
            title="脱敏验证"
            extra={
              checks && (
                <span className="muted small">
                  {dt(checks.at)} 跑的{x.verify_expire ? `，${dt(x.verify_expire)} 前有效` : ''}
                </span>
              )
            }
          >
            {checks ? (
              <div className="stack">
                <CheckRow
                  ok={checks.direct.ok}
                  name="不含直接标识（姓名、手机号、身份证号、门牌号）"
                  value={checks.direct.ok ? '没有' : `用到了 ${checks.direct.fields.join('、')}`}
                />
                <CheckRow
                  ok={checks.k.ok}
                  name={`最小统计单元 ≥ ${checks.k.bar}（防止反推到个人）`}
                  value={`${checks.k.cells} 格、${checks.k.records.toLocaleString('zh-CN')} 条；最小一格 ${checks.k.min}${checks.k.cell ? `（${checks.k.cell}）` : ''}`}
                />
                <CheckRow
                  ok={checks.reid.ok}
                  name={`重识别测试：再叠加「${checks.reid.dim}」后每格 ≥ ${checks.reid.bar}`}
                  value={`最小一格 ${checks.reid.min}`}
                />
              </div>
            ) : (
              <p className="muted small">
                还没跑。合规审查通过后，按统计口径用平台真实数据分组算最小一格，不够 {p.k_min}{' '}
                就放大统计单元或减少分组维度。
              </p>
            )}
          </Section>
          <Section
            title={`订阅方（${x.subs} 家在订）`}
            extra={<span className="muted small">订阅、退订是合作方在门户操作的（模拟）</span>}
          >
            {x.sub_rows.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>订阅方</th>
                      <th>类型</th>
                      <th>订阅期</th>
                      <th>状态</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {x.sub_rows.map((s) => (
                      <tr key={s.id}>
                        <td>{s.subscriber}</td>
                        <td className="nowrap">{p.subscriber_kinds[s.kind]}</td>
                        <td className="nowrap num">
                          {s.start_on} 起{s.end_on ? ` · ${s.end_on} 止` : ''}
                        </td>
                        <td className="nowrap">
                          <Tag tone={s.status === 'active' ? 'ok' : 'dim'}>{p.sub_status[s.status]}</Tag>
                          {s.end_reason && <span className="muted small"> {s.end_reason}</span>}
                        </td>
                        <td className="r">
                          {w && s.status === 'active' && (
                            <ReasonButton
                              label="模拟：退订"
                              title={`${s.subscriber} 退订`}
                              text="订阅到今天为止，本月按天折算出账。"
                              need="退订原因"
                              onOk={(note) => act(`/api/md/subs/${s.id}/end`, { note }, '已退订')}
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted small">还没有订阅</p>
            )}
          </Section>
          {x.bills.length > 0 && (
            <Section
              title="月底出账"
              extra={<span className="muted small">按订阅天数折算，每张生成一张应收结算单</span>}
            >
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>账期</th>
                      <th>订阅方</th>
                      <th className="r">天数</th>
                      <th className="r">金额</th>
                      <th>结算单</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.bills.map((b) => (
                      <tr key={b.id}>
                        <td className="num nowrap">{b.period}</td>
                        <td>{b.subscriber}</td>
                        <td className="r num">{b.days}</td>
                        <td className="r num">{yuan(b.amount)}</td>
                        <td className="nowrap">
                          {b.settlement_id && (
                            <button
                              className="link small mono"
                              onClick={() => navigate(`/finance/settle?id=${b.settlement_id}`)}
                            >
                              {b.settlement_no}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
          {x.shares.length > 0 && x.status !== 'design' && (
            <Section title="各小区数据占比" extra={<span className="muted small">订阅收入的物业分成按它分</span>}>
              <HBars items={x.shares.map((s) => ({ name: s.community, value: s.share }))} fmt={(v) => pct(v)} />
            </Section>
          )}
          {x.assets.length > 0 && (
            <Section title="挂钩的数据资产">
              <ul className="list">
                {x.assets.map((a) => (
                  <li key={a.id}>
                    <button className="link" onClick={() => navigate(`/data/assets?id=${a.id}`)}>
                      {a.no} {a.name}
                    </button>
                    <span className="li-main muted small">
                      {o.asset.status[a.status]}
                      {a.net > 0 && ` · 账面净值 ${yuan(a.net)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {x && edit && (
        <EditModal
          x={x}
          o={p}
          onClose={() => setEdit(false)}
          onOk={(b) => act(`${base}/edit`, b, '已调整，要重跑脱敏验证')}
        />
      )}
    </Sheet>
  );
}

function CheckRow({ ok, name, value }: { ok: boolean; name: string; value: string }) {
  return (
    <div className="row">
      <span className="grow">
        {name}
        <span className="muted small"> · {value}</span>
      </span>
      <Tag tone={ok ? 'ok' : 'danger'}>{ok ? '通过' : '不通过'}</Tag>
    </div>
  );
}

function EditModal({
  x,
  o,
  onClose,
  onOk,
}: {
  x: Detail;
  o: ProductOptions;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const [unit, setUnit] = useState(x.unit);
  const [dims, setDims] = useState<string[]>(x.dims);
  const [price, setPrice] = useState(String(x.price));
  return (
    <Modal
      title="调整统计口径 / 价格"
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              if ((await onOk({ unit, dims, price: Number(price) || 0 })) !== undefined) close();
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="统计单元" help="放大统计单元（楼栋 → 小区 → 全区）每格人数会变多" full>
          <select className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>
            {Object.entries(o.units).map(([k, n]) => (
              <option key={k} value={k}>
                {n}（{o.level_names[o.levels[k]]}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="分组维度" full>
          <MultiChips
            options={Object.entries(o.bases[x.base].dims).map(([k, n]) => ({ value: k, label: n }))}
            value={dims}
            onChange={setDims}
          />
        </Field>
        <Field label={`价格（元 / ${x.cycle === 'once' ? '次' : o.cycles[x.cycle].replace('按', '')}）`} full>
          <input
            className="input"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
      </div>
      <p className="muted small mt">改了口径要重跑脱敏验证才能上架。</p>
    </Modal>
  );
}

function AddModal({ o, onClose, onDone }: { o: Opts; onClose: () => void; onDone: (id: number) => void }) {
  const p = o.product;
  const { act } = useAct(() => undefined);
  const [v, setV] = useState({ name: '', desc: '', base: 'resident', unit: 'community', form: '', cycle: 'month' });
  const [dims, setDims] = useState<string[]>([]);
  const [fields, setFields] = useState<string[]>([]);
  const [minAge, setMinAge] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [price, setPrice] = useState('');
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const dsKey = p.bases[v.base].dataset;
  const ds = o.grant.datasets[dsKey];
  return (
    <Modal
      title="新建数据产品"
      width={580}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!v.name.trim() || !fields.length}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/md/products',
                {
                  ...v,
                  dims,
                  sources: { [dsKey]: fields },
                  min_age: v.base === 'resident' ? Number(minAge) || 0 : 0,
                  categories: v.base === 'order' ? cats : [],
                  price: Number(price) || 0,
                },
                '已立项',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            立项
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="产品名称" required>
          <input className="input" value={v.name} onChange={set('name')} />
        </Field>
        <Field label="交付形式">
          <input className="input" value={v.form} onChange={set('form')} placeholder="API / 月报 / 看板" />
        </Field>
        <Field label="说明" full>
          <input className="input" value={v.desc} onChange={set('desc')} />
        </Field>
        <Field label="按哪张表统计">
          <select
            className="select"
            value={v.base}
            onChange={(e) => {
              setV({ ...v, base: e.target.value });
              setDims([]);
              setFields([]);
            }}
          >
            {Object.entries(p.bases).map(([k, b]) => (
              <option key={k} value={k}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="统计单元">
          <select className="select" value={v.unit} onChange={set('unit')}>
            {Object.entries(p.units).map(([k, n]) => (
              <option key={k} value={k}>
                {n}（{p.levels[k]}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="分组维度" full>
          <MultiChips
            options={Object.entries(p.bases[v.base].dims).map(([k, n]) => ({ value: k, label: n }))}
            value={dims}
            onChange={setDims}
          />
        </Field>
        {v.base === 'resident' && (
          <Field label="只算多少岁以上（可不填）" full>
            <input
              className="input"
              inputMode="numeric"
              value={minAge}
              onChange={(e) => setMinAge(e.target.value.replace(/\D/g, '').slice(0, 3))}
            />
          </Field>
        )}
        {v.base === 'order' && (
          <Field label="只算这些品类（不选 = 全部）" full>
            <MultiChips options={p.categories.map((c) => ({ value: c, label: c }))} value={cats} onChange={setCats} />
          </Field>
        )}
        <Field label={`用到「${ds.name}」的哪些字段`} required help="橙色是直接标识，合规审查不会通过" full>
          <MultiChips
            options={Object.entries(ds.fields).map(([k, n]) => ({
              value: k,
              label: <span className={ds.direct.includes(k) ? 'warn-text' : ''}>{n}</span>,
            }))}
            value={fields}
            onChange={setFields}
          />
        </Field>
        <Field label="计费周期">
          <select className="select" value={v.cycle} onChange={set('cycle')}>
            {Object.entries(p.cycles).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="价格（元）" help="提交合规审查前要定价">
          <input
            className="input"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
      </div>
    </Modal>
  );
}
