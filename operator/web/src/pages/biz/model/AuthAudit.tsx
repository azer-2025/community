import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { LineChart } from '../../../components/charts';
import { Field, LoadError, Loading, Modal, MultiChips, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, wan } from '../kit';
import { type Ev, FormButton, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { MdOptions } from './ModelRelease';

interface Grant {
  id: number;
  no: string;
  kind: string;
  grantee_id: number | null;
  grantee: string;
  dataset: string;
  dataset_name: string;
  fields: string[];
  field_names: string[];
  sensitive: string[];
  direct: string[];
  purpose: string;
  basis: string;
  daily_limit: number;
  export: boolean;
  status: string;
  valid_from: string | null;
  valid_to: string | null;
  reason: string;
  applicant: string;
  approver: string;
  calls30: number;
  abnormal30: number;
  created_at: string;
}

interface Access {
  id: number;
  at: string;
  grant_id: number;
  grant_no: string;
  grantee: string;
  kind: string;
  dataset_name: string;
  action: string;
  count: number;
  fields: string[];
  extra: string[];
  denied: boolean;
  anomalies: string[];
}

interface Detail extends Grant {
  check: string[];
  abnormal: Access[];
  recent: Access[];
  daily: { day: string; count: number }[];
  events: Ev[];
}

interface Stats {
  active: number;
  todo: number;
  paused: number;
  calls: number;
  abnormal: number;
  by_kind: Record<string, number>;
}

const TONES = {
  apply: 'soft',
  approve: 'warn',
  active: 'ok',
  review: 'solid',
  paused: 'danger',
  revoked: 'dim',
  rejected: 'dim',
} as const;

/** 流程条上停在哪：暂停算在「生效」这一步出了问题，驳回算在「审批」没过 */
const stageOf = (g: Grant) => (g.status === 'paused' ? 'active' : g.status === 'rejected' ? 'approve' : g.status);

/** 授权审计：谁在用居民的哪些数据、凭什么用、用了多少；异常访问按规则现算，严重的系统当场暂停授权。 */
export default function AuthAudit() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const [view, setView] = useState<'grants' | 'logs' | 'abnormal'>('grants');
  const opts = useLoad(() => api<MdOptions>('/api/md/options'));
  const list = useLoad(() => api<{ rows: Grant[]; stats: Stats }>('/api/md/grants'));
  const logs = useLoad(() => api<Access[]>('/api/md/access'));
  const [adding, setAdding] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error || logs.error)
    return <LoadError error={opts.error || list.error || logs.error} onRetry={list.reload} />;
  if (!opts.data || !list.data || !logs.data) return <Loading />;
  const o = opts.data.grant;
  const { rows, stats } = list.data;
  const S = statusMap(o.status, TONES);
  const bad = logs.data.filter((l) => l.anomalies.length);
  const reload = () => {
    list.reload();
    logs.reload();
  };
  const head = {
    title: '授权审计',
    live: true,
    sub: `智能体、合作方、数据产品、运营人员用居民数据都要有授权：说清用途和依据，敏感信息要居民单独同意；到期前 ${o.review_days} 天自动复审，到期没续的自动回收；超范围、夜间批量导出系统当场暂停`,
    actions: (
      <>
        <Seg
          value={view}
          onChange={setView}
          items={[
            { value: 'grants', label: '授权清单', count: rows.length },
            { value: 'logs', label: '访问日志', count: logs.data.length },
            { value: 'abnormal', label: '异常访问', count: bad.length },
          ]}
        />
        {me.can_write && (
          <button className="btn primary" onClick={() => setAdding(true)}>
            提交授权申请
          </button>
        )}
      </>
    ),
    stats: [
      { label: '生效中的授权', value: stats.active, unit: '条', foot: `暂停中 ${stats.paused} 条` },
      { label: '待审批 / 复审', value: stats.todo, unit: '条', foot: '审批、续期要管理员' },
      { label: '近 30 天读取', value: wan(stats.calls), unit: '条', foot: '访问日志按天汇总到昨天' },
      {
        label: '近 30 天异常访问',
        value: stats.abnormal,
        unit: '次',
        foot: Object.entries(stats.by_kind)
          .filter(([, n]) => n)
          .map(([k, n]) => `${SHORT[k] ?? k} ${n}`)
          .join(' · '),
      },
    ],
  };
  return (
    <>
      {view === 'grants' ? (
        <ListPage
          key="grants"
          {...head}
          stages={stagesOf(o.stage_names, o.stages)}
          stageOf={stageOf}
          flowTitle="授权流程"
          tabs={[
            { value: 'all', label: '全部' },
            { value: 'agent', label: '自营智能体', filter: (g) => g.kind === 'agent' },
            { value: 'listing', label: '第三方智能体', filter: (g) => g.kind === 'listing' },
            { value: 'partner', label: '合作方', filter: (g) => g.kind === 'provider' || g.kind === 'partner' },
            { value: 'product', label: '数据产品', filter: (g) => g.kind === 'product' },
            { value: 'staff', label: '运营人员', filter: (g) => g.kind === 'staff' },
          ]}
          search={(g) => `${g.no} ${g.grantee} ${g.dataset_name} ${g.purpose}`}
          searchHint="搜使用方、数据、用途"
          rows={rows}
          onRow={(g) => setOpen(g.id)}
          columns={[
            {
              title: '使用方',
              render: (g) => (
                <>
                  <span className="cell-title">{g.grantee}</span>
                  <span className="cell-sub">
                    {o.kinds[g.kind]} · <span className="mono nowrap">{g.no}</span>
                  </span>
                </>
              ),
            },
            {
              title: '数据',
              render: (g) => (
                <>
                  <span className="cell-title">{g.dataset_name}</span>
                  <span className="cell-sub">{g.field_names.join('、')}</span>
                </>
              ),
            },
            { title: '用途', render: (g) => <span className="sub">{g.purpose}</span> },
            { title: '依据', render: (g) => o.basis[g.basis] ?? '—', nowrap: true },
            { title: '有效期至', render: (g) => g.valid_to ?? <span className="muted">—</span>, nowrap: true },
            { title: '近 30 天读取', render: (g) => wan(g.calls30), align: 'r' },
            {
              title: '异常',
              render: (g) =>
                g.abnormal30 ? (
                  <span className="danger-text">{g.abnormal30} 次</span>
                ) : (
                  <span className="muted">—</span>
                ),
              align: 'r',
              nowrap: true,
            },
            { title: '状态', render: (g) => <Status map={S} value={g.status} /> },
          ]}
        />
      ) : (
        <ListPage
          key={view}
          {...head}
          tabs={[
            { value: 'all', label: '全部' },
            ...Object.entries(o.actions).map(([k, name]) => ({
              value: k,
              label: name,
              filter: (l: Access) => l.action === k,
            })),
          ]}
          search={(l) => `${l.grantee} ${l.dataset_name} ${l.grant_no}`}
          searchHint="搜使用方、数据、授权编号"
          rows={view === 'abnormal' ? bad : logs.data}
          onRow={(l) => setOpen(l.grant_id)}
          empty={view === 'abnormal' ? '近 30 天没有异常访问' : '近 30 天没有访问'}
          columns={[
            { title: '时间', render: (l) => <span className="mono">{dt(l.at)}</span>, nowrap: true },
            {
              title: '使用方',
              render: (l) => (
                <>
                  <span className="cell-title">{l.grantee}</span>
                  <span className="cell-sub">{o.kinds[l.kind]}</span>
                </>
              ),
            },
            {
              title: '数据 / 字段',
              render: (l) => (
                <>
                  <span className="cell-title">{l.dataset_name}</span>
                  <span className="cell-sub">
                    {l.fields.join('、')}
                    {l.extra.length > 0 && <span className="danger-text">（超出：{l.extra.join('、')}）</span>}
                  </span>
                </>
              ),
            },
            { title: '操作', render: (l) => o.actions[l.action], nowrap: true },
            { title: '条数', render: (l) => l.count.toLocaleString('zh-CN'), align: 'r' },
            { title: '对应授权', render: (l) => <span className="mono muted">{l.grant_no}</span>, nowrap: true },
            {
              title: '判断',
              render: (l) =>
                l.anomalies.length ? (
                  <span className="danger-text small">{l.anomalies.map((k) => o.anomalies[k]).join('；')}</span>
                ) : (
                  <Tag tone="ok">正常</Tag>
                ),
            },
          ]}
        />
      )}
      {open && <GrantSheet id={open} o={opts.data} onClose={() => setOpen(null)} changed={reload} />}
      {adding && (
        <ApplyModal
          o={opts.data}
          onClose={() => setAdding(false)}
          onDone={(id) => {
            reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

const SHORT: Record<string, string> = {
  scope: '超范围',
  rate: '超频',
  night: '夜间导出',
  export: '无权导出',
  denied: '已拦截',
};

function GrantSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: MdOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/md/grants/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const g = o.grant;
  const x = d.data;
  const base = `/api/md/grants/${id}`;
  const admin = g.approver_roles.includes(me.role);
  const w = me.can_write;
  const [amend, setAmend] = useState(false);
  /** 到期前 review_days 天内的复审通过才续期；有效期中途的复审（整改后）只恢复生效 */
  const atExpiry =
    !!x?.valid_to && new Date(x.valid_to).getTime() - new Date(o.today).getTime() <= g.review_days * 86400000;
  return (
    <Sheet
      title={x ? `${x.grantee} · ${x.dataset_name}` : '数据授权'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(g.status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {w && ['active', 'review'].includes(x.status) && (
              <ReasonButton
                label="暂停授权"
                title={`暂停「${x.grantee}」的授权`}
                text="暂停后对方立即读不到这类数据，再访问会被拦截并记为异常；整改后转复审，复审通过才恢复。"
                need="暂停原因"
                danger
                onOk={(note) => act(`${base}/pause`, { note }, '已暂停授权')}
              />
            )}
            {x.kind === 'product' && (
              <button className="btn" onClick={() => navigate(`/data/products?id=${x.grantee_id}`)}>
                看数据产品
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {w && x.status === 'apply' && admin && (
              <ReasonButton
                label="驳回"
                title="驳回授权申请"
                text="按规则补不齐的（比如第三方要直接标识）直接驳回，使用方要重新提申请。"
                need="驳回原因"
                onOk={(note) => act(`${base}/decide`, { ok: false, note }, '已驳回')}
              />
            )}
            {w && x.status === 'apply' && (
              <>
                <button className="btn" onClick={() => setAmend(true)}>
                  修改申请
                </button>
                <button className="btn primary" onClick={() => act(`${base}/submit`, {}, '已转审批')}>
                  材料齐全，转审批
                </button>
              </>
            )}
            {w && x.status === 'approve' && admin && (
              <>
                <ReasonButton
                  label="驳回"
                  title="驳回授权申请"
                  text="驳回后使用方要重新提申请。"
                  need="驳回原因"
                  onOk={(note) => act(`${base}/decide`, { ok: false, note }, '已驳回')}
                />
                <button className="btn primary" onClick={() => act(`${base}/decide`, { ok: true }, '授权已生效')}>
                  审批通过
                </button>
              </>
            )}
            {w && x.status === 'active' && (
              <button className="btn primary" onClick={() => act(`${base}/review`, {}, '已发起复审')}>
                发起复审
              </button>
            )}
            {w && ['review', 'paused'].includes(x.status) && (
              <ReasonButton
                label="回收"
                title="回收授权"
                text="回收后对方不能再读这类数据；要再用得重新申请。"
                need="回收原因"
                danger
                onOk={(note) => act(`${base}/revoke`, { note }, '已回收')}
              />
            )}
            {w && x.status === 'review' && admin && (
              <FormButton
                label={atExpiry ? '复审通过，续期' : '复审通过，恢复生效'}
                title={
                  atExpiry
                    ? `复审通过，从 ${x.valid_to} 起续 ${g.months[g.third.includes(x.kind) ? 'third' : 'inside']} 个月`
                    : `复审通过，恢复生效（有效期仍到 ${x.valid_to}）`
                }
                primary
                fields={[{ key: 'note', label: '复审意见（近 30 天有异常访问时必填）', type: 'textarea' }]}
                onOk={(v) => act(`${base}/renew`, { note: v.note }, atExpiry ? '已续期' : '已恢复生效')}
              />
            )}
            {w && x.status === 'paused' && (
              <ReasonButton
                label="整改完成，转复审"
                title="整改完成，转复审"
                text="使用方说明整改情况后转复审，管理员复审通过才恢复生效。"
                need="整改情况"
                primary
                onOk={(note) => act(`${base}/resume`, { note }, '已转复审')}
              />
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
            <FlowStrip
              stages={stagesOf(g.stage_names, g.stages)}
              current={stageOf(x)}
              failed={['paused', 'rejected'].includes(x.status)}
            />
            {x.reason && (
              <div className={`notice-bar mt${x.status === 'paused' ? ' danger' : ''}`}>
                {x.status === 'paused' ? '暂停原因' : x.status === 'rejected' ? '驳回原因' : '回收原因'}：{x.reason}
              </div>
            )}
            {x.check.length > 0 && <div className="notice-bar mt">还不能批：{x.check.join('；')}</div>}
            {x.status === 'approve' && !admin && !x.check.length && (
              <div className="notice-bar mt">材料齐全，等管理员（合规负责人）审批</div>
            )}
          </Section>
          <Section title="授权内容">
            <KV
              items={{
                授权编号: <span className="mono">{x.no}</span>,
                使用方: `${x.grantee}（${g.kinds[x.kind]}）`,
                数据: x.dataset_name,
                可用字段: (
                  <div className="chips">
                    {x.field_names.map((f) => (
                      <Tag key={f} tone={x.sensitive.includes(f) ? 'danger' : x.direct.includes(f) ? 'warn' : 'soft'}>
                        {f}
                        {x.sensitive.includes(f) ? ' · 敏感' : x.direct.includes(f) ? ' · 直接标识' : ''}
                      </Tag>
                    ))}
                  </div>
                ),
                用途: x.purpose,
                依据: g.basis[x.basis] ?? '—',
                每日上限: `${x.daily_limit.toLocaleString('zh-CN')} 条`,
                导出: x.export ? '可以导出' : '不能导出，只能查询 / 调用',
                有效期: x.valid_to ? `${x.valid_from} 至 ${x.valid_to}` : '审批通过后生效',
                '申请 / 审批': `${x.applicant}${x.approver ? ` / ${x.approver}` : ''}`,
              }}
            />
          </Section>
          {x.calls30 > 0 && (
            <Section
              title="近 30 天每天读取"
              extra={<span className="muted small">访问日志是使用方那边发生的（模拟）</span>}
            >
              <LineChart
                data={x.daily.map((v) => ({ label: v.day, 读取: v.count }))}
                x="label"
                series={[{ key: '读取', label: '读取条数' }]}
                height={170}
              />
            </Section>
          )}
          <Section title={`近 30 天异常访问（${x.abnormal.length}）`}>
            {x.abnormal.length ? (
              <ul className="list">
                {x.abnormal.map((l) => (
                  <li key={l.id}>
                    <span className="mono muted small">{dt(l.at)}</span>
                    <span className="li-main">
                      {g.actions[l.action]} {l.count.toLocaleString('zh-CN')} 条 ·{' '}
                      <span className="danger-text">{l.anomalies.map((k) => g.anomalies[k]).join('；')}</span>
                      {l.extra.length > 0 && <span className="muted">（读了 {l.extra.join('、')}）</span>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">没有异常</p>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {x && amend && (
        <ApplyModal
          o={o}
          init={x}
          onClose={() => setAmend(false)}
          onDone={() => {
            d.reload();
            changed();
          }}
        />
      )}
    </Sheet>
  );
}

/** 提交申请；传 init 就是待补材料时按核对意见修改（使用方、数据类型不能改） */
function ApplyModal({
  o,
  init,
  onClose,
  onDone,
}: {
  o: MdOptions;
  init?: Grant;
  onClose: () => void;
  onDone: (id: number) => void;
}) {
  const g = o.grant;
  const { act } = useAct(() => undefined);
  const [kind, setKind] = useState(init?.kind ?? 'agent');
  const [who, setWho] = useState(init?.grantee_id ? String(init.grantee_id) : '');
  const [name, setName] = useState(init?.kind === 'partner' ? init.grantee : '');
  const [dataset, setDataset] = useState(init?.dataset ?? 'resident');
  const [fields, setFields] = useState<string[]>(init?.fields ?? []);
  const [purpose, setPurpose] = useState(init?.purpose ?? '');
  const [basis, setBasis] = useState(init?.basis ?? 'consent');
  const [limit, setLimit] = useState(String(init?.daily_limit ?? 500));
  const [exp, setExp] = useState(init?.export ?? false);
  const fixed = !!init;
  const ds = g.datasets[dataset];
  const options = g.grantees[kind] ?? [];
  const pick = (k: string) => {
    setKind(k);
    setWho('');
    setExp(false);
  };
  return (
    <Modal
      title={init ? `修改申请 ${init.no}` : '提交数据授权申请'}
      width={560}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={(kind === 'partner' ? !name.trim() : !who) || !fields.length}
            onClick={async () => {
              if (init) {
                const body = { fields, purpose, basis, daily_limit: Number(limit) || 0, export: exp };
                const r = await act<{ check: string[] }>(`/api/md/grants/${init.id}/amend`, body, '已修改');
                if (r) {
                  close();
                  onDone(init.id);
                }
                return;
              }
              const r = await act<{ id: number }>(
                '/api/md/grants',
                {
                  kind,
                  grantee_id: kind === 'partner' ? null : Number(who),
                  name,
                  dataset,
                  fields,
                  purpose,
                  basis,
                  daily_limit: Number(limit) || 0,
                  export: exp,
                },
                '已提交，补齐材料后转审批',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            {init ? '保存' : '提交'}
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="使用方类型">
          <select className="select" value={kind} disabled={fixed} onChange={(e) => pick(e.target.value)}>
            {Object.entries(g.kinds).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="使用方" required>
          {kind === 'partner' ? (
            <input
              className="input"
              value={name}
              disabled={fixed}
              onChange={(e) => setName(e.target.value)}
              placeholder="机构全称"
            />
          ) : (
            <select className="select" value={who} disabled={fixed} onChange={(e) => setWho(e.target.value)}>
              <option value="">选择…</option>
              {fixed && !options.some((x) => String(x.id) === who) && <option value={who}>{init?.grantee}</option>}
              {options.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="数据">
          <select
            className="select"
            value={dataset}
            disabled={fixed}
            onChange={(e) => {
              setDataset(e.target.value);
              setFields([]);
            }}
          >
            {Object.entries(g.datasets).map(([k, v]) => (
              <option key={k} value={k}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="依据">
          <select className="select" value={basis} onChange={(e) => setBasis(e.target.value)}>
            {Object.entries(g.basis).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="要用的字段"
          required
          help="红色是敏感个人信息（要居民同意或法定职责），橙色是直接标识（第三方、数据产品不能用）"
          full
        >
          <MultiChips
            options={Object.entries(ds.fields).map(([k, n]) => ({
              value: k,
              label: (
                <span className={ds.sensitive.includes(k) ? 'danger-text' : ds.direct.includes(k) ? 'warn-text' : ''}>
                  {n}
                </span>
              ),
            }))}
            value={fields}
            onChange={setFields}
          />
        </Field>
        <Field label="用途" required full>
          <input
            className="input"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="写清楚拿这些数据做什么"
          />
        </Field>
        <Field label="每日上限（条）">
          <input
            className="input"
            inputMode="numeric"
            value={limit}
            onChange={(e) => setLimit(e.target.value.replace(/\D/g, '').slice(0, 7))}
          />
        </Field>
        <Field label="导出">
          <label className="row small">
            <input
              type="checkbox"
              checked={exp}
              disabled={!g.export_kinds.includes(kind)}
              onChange={(e) => setExp(e.target.checked)}
            />
            {g.export_kinds.includes(kind) ? '需要导出' : `${g.kinds[kind]}不能导出`}
          </label>
        </Field>
      </div>
      <p className="muted small mt">
        有效期：平台内部 {g.months.inside} 个月、第三方 {g.months.third}{' '}
        个月；第三方智能体只能用上架时申请过的数据。提交后系统按规则核对，齐全才转审批。
      </p>
    </Modal>
  );
}
