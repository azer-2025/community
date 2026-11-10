import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, Tag, Timeline } from '../kit';
import {
  CERT_STATE,
  FormButton,
  type OnboardOptions,
  type ProviderDetail,
  type ProviderRow,
  pct,
  ReasonButton,
  timeline,
  useAct,
} from '../live';

const stagesOf = (o: OnboardOptions): Stage[] => Object.entries(o.stages).map(([value, label]) => ({ value, label }));

/** 列表里的「当前环节」 */
function StageTag({ r, o }: { r: ProviderRow; o: OnboardOptions }) {
  if (r.rejected) return <Tag tone="danger">{r.stage === 'trial' ? '已终止合作' : `${o.stages[r.stage]}驳回`}</Tag>;
  if (r.stage === 'live') return <Tag tone="ok">已上线</Tag>;
  if (r.stage === 'trial') return <Tag tone="warn">试运营</Tag>;
  return <Tag tone={r.stage === 'submit' ? 'soft' : 'solid'}>{o.stages[r.stage]}</Tag>;
}

const doing = (r: ProviderRow) => !r.rejected && !['trial', 'live'].includes(r.stage);

/** 入驻审核：服务商从提交申请到正式上线，逐环节审核，任一环节可驳回；资质、签约、接入、试运营都有放行条件。 */
export default function Onboarding() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<OnboardOptions>('/api/onboard/options'));
  const list = useLoad(() => api<ProviderRow[]>('/api/onboard/providers'));
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const month = o.today.slice(0, 7);
  return (
    <>
      <ListPage
        live
        title="入驻审核"
        sub="家政、维修、养老、医疗、商户等服务商的入驻申请：材料传齐才受理，资质全部有效才签约，联调验收后先在 1 个小区试运营，达标再转正"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 代录申请
            </button>
          )
        }
        stages={stagesOf(o)}
        stageOf={(r) => r.stage}
        flowTitle="入驻流程"
        stats={[
          { label: '审核中', value: rows.filter(doing).length, unit: '家', foot: '没驳回、还没上线' },
          {
            label: '本月新申请',
            value: rows.filter((r) => (r.submitted_at ?? '').slice(0, 7) === month).length,
            unit: '家',
          },
          {
            label: '试运营 / 已上线',
            value: `${rows.filter((r) => r.onboarded && r.stage === 'trial').length} / ${rows.filter((r) => r.onboarded && r.stage === 'live').length}`,
            unit: '家',
            foot: '能接单的服务商',
          },
          {
            label: '驳回',
            value: rows.filter((r) => r.rejected).length,
            unit: '家',
            foot: '等服务商补材料后重新提交',
          },
        ]}
        before={
          <Card title="放行条件" hint="后端按这些规则拦">
            <KV
              items={{
                受理: '按品类要交的企业证照、从业人员证照都传了才受理',
                初审: '统一社会信用代码 18 位、法人和联系电话齐全',
                资质核验: '每类证照至少一份有效（接口核验通过或人工复核通过、没过期）',
                签约: `定服务商分成（${pct(o.share_rate_range[0])}～${pct(o.share_rate_range[1])}，签约当月起生效）、在手单上限、接入方式`,
                试运营: `验收后只在 1 个小区接单、派单权重 ×${o.trial.weight}；满 ${o.trial.days} 天、完成 ≥${o.trial.min_orders} 单、综合分 ≥${o.trial.pass_score} 才能转正`,
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'doing', label: '审核中', filter: doing },
          { value: 'trial', label: '试运营', filter: (r) => r.stage === 'trial' && !r.rejected },
          { value: 'rejected', label: '已驳回', filter: (r) => r.rejected },
          { value: 'live', label: '已上线', filter: (r) => r.stage === 'live' },
        ]}
        search={(r) => `${r.name} ${r.short} ${r.category} ${r.code}`}
        searchHint="搜申请方、品类"
        rows={rows}
        onRow={(r) => setSp({ id: String(r.id) }, { replace: true })}
        columns={[
          {
            title: '申请方',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.channel} · {r.staff} 人
                </span>
              </>
            ),
          },
          { title: '品类', render: (r) => r.category, nowrap: true },
          { title: '申请覆盖小区', render: (r) => <span className="sub">{r.community_names.join('、')}</span> },
          { title: '提交时间', render: (r) => <span className="sub">{dt(r.submitted_at)}</span>, nowrap: true },
          {
            title: '材料',
            render: (r) =>
              r.missing.length ? (
                <span className="warn-text">缺 {r.missing.length} 类</span>
              ) : r.gaps.length ? (
                <span className="danger-text">{r.gaps.length} 项有问题</span>
              ) : (
                <span className="sub">齐全有效</span>
              ),
            nowrap: true,
          },
          { title: '当前环节', render: (r) => <StageTag r={r} o={o} /> },
          { title: '经办人', render: (r) => r.handler || '—', nowrap: true },
        ]}
      />
      {open && <ProviderSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={list.reload} />}
      {creating && (
        <CreateModal
          o={o}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            list.reload();
            setSp({ id: String(id) }, { replace: true });
          }}
        />
      )}
    </>
  );
}

function ProviderSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: OnboardOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<ProviderDetail>(`/api/onboard/providers/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/onboard/providers/${id}/${a}`;
  const can = me.can_write;
  const reject =
    x && can && !x.rejected && x.stage !== 'live' ? (
      <ReasonButton
        label={x.stage === 'trial' ? '终止合作' : '驳回'}
        title={x.stage === 'trial' ? `终止和「${x.short}」的合作` : `驳回「${x.short}」`}
        text={
          x.stage === 'trial'
            ? '试运营不达标，终止后不再派单，要重新申请入驻。'
            : `在「${o.stages[x.stage]}」驳回，服务商收到短信和门户通知，补齐后可重新提交。`
        }
        need="原因（会发给服务商）"
        danger
        onOk={(r) => act(path('reject'), { note: r }, '已驳回并通知服务商')}
      />
    ) : null;
  return (
    <Sheet
      title={x ? x.name : '入驻申请'}
      width={660}
      onClose={onClose}
      extra={x && <StageTag r={x} o={o} />}
      footer={(close) =>
        x && (
          <>
            {x.credentials.length > 0 && (
              <button className="btn" onClick={() => navigate(`/service/qualification?provider=${x.id}`)}>
                看证照
              </button>
            )}
            {x.signed && (
              <button className="btn" onClick={() => navigate(`/service/config?id=${x.id}`)}>
                看接入配置
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.rejected && x.stage !== 'trial' && (
              <button className="btn" onClick={() => act(path('resubmit'), {}, '服务商已补交，回到原环节重新审核')}>
                模拟：服务商补交后重新提交
              </button>
            )}
            {can && !x.rejected && x.missing.length > 0 && (
              <button className="btn" onClick={() => act(path('materials'), {}, '服务商已上传，系统已自动核验')}>
                模拟：服务商上传缺的材料
              </button>
            )}
            {reject}
            {can && !x.rejected && x.stage === 'submit' && (
              <button className="btn primary" onClick={() => act(path('advance'), {}, '已受理，进入初审')}>
                受理，进入初审
              </button>
            )}
            {can && !x.rejected && x.stage === 'first' && (
              <FormButton
                label="初审通过"
                title="初审"
                primary
                hint="核对主体信息：统一社会信用代码、法人、经营范围是否和申请品类一致。"
                fields={[
                  { key: 'note', label: '初审意见', type: 'textarea', init: '主体信息完整，经营范围与品类一致' },
                ]}
                onOk={(v) => act(path('advance'), v, '初审通过，转资质核验')}
              />
            )}
            {can && !x.rejected && x.stage === 'qual' && (
              <button className="btn primary" onClick={() => act(path('advance'), {}, '资质齐全，进入签约')}>
                资质齐全，进入签约
              </button>
            )}
            {can && !x.rejected && x.stage === 'sign' && (
              <FormButton
                label="签约"
                title={`签约 · ${x.short}`}
                primary
                hint={`分成比例签约当月（${o.period}）起生效；在手单上限是同时最多接几单，人员停岗会再往下扣。`}
                fields={[
                  {
                    key: 'rate',
                    label: '服务商分得流水（%）',
                    type: 'number',
                    init: String(o.share_rate_default * 100),
                  },
                  { key: 'capacity', label: '在手单上限', type: 'number', init: String(Math.min(6, x.staff)) },
                  { key: 'mode', label: '接入方式', type: 'select', options: Object.entries(o.access_modes) },
                ]}
                onOk={(v) =>
                  act(
                    path('sign'),
                    { rate: Number(v.rate) / 100, capacity: Number(v.capacity), mode: v.mode },
                    '已签约，去配接入',
                  )
                }
              />
            )}
            {can && !x.rejected && x.stage === 'config' && (
              <button className="btn primary" onClick={() => navigate(`/service/config?id=${x.id}`)}>
                去接入配置
              </button>
            )}
            {can && !x.rejected && x.stage === 'trial' && (
              <button className="btn primary" onClick={() => act(path('live'), {}, '已转正，放开到全部签约小区')}>
                试运营达标，转正
              </button>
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
            <FlowStrip stages={stagesOf(o)} current={x.stage} failed={x.rejected} />
            {x.rejected && x.opinion && <div className="notice-bar danger mt">驳回原因：{x.opinion}</div>}
            {!x.rejected && x.stage === 'qual' && x.gaps.length > 0 && (
              <div className="notice-bar mt">资质还有问题，处理完才能签约：{x.gaps.join('、')}</div>
            )}
            {x.onboarded && x.block && <div className="notice-bar danger mt">现在派不了单：{x.block}</div>}
          </Section>
          {x.trial && (
            <Section
              title="试运营评估"
              extra={
                <span className="muted small">
                  在{x.trial_community}接单 · 派单权重 ×{x.weight}
                </span>
              }
            >
              <ul className="list">
                {x.trial.checks.map((c) => (
                  <li key={c.name} style={{ padding: '8px 0' }}>
                    <div className="li-main">
                      <div className="li-title">{c.name}</div>
                    </div>
                    <span className="sub" style={{ marginRight: 12 }}>
                      {c.value}
                    </span>
                    <Tag tone={c.ok ? 'ok' : 'warn'}>{c.ok ? '达标' : '未达标'}</Tag>
                  </li>
                ))}
              </ul>
              <p className="muted small mt">按试运营以来派给它的 {x.trial.orders} 单算，口径和月度 SLA 一样。</p>
            </Section>
          )}
          <Section title="主体信息">
            <KV
              items={{
                服务品类: x.category,
                可提供服务: x.services.join('、') || '—',
                统一社会信用代码: <span className="mono">{x.credit_code || '未填'}</span>,
                法人: x.legal,
                联系电话: x.phone,
                从业人数: `${x.staff} 人`,
                申请覆盖小区: x.community_names.join('、'),
                提交: `${dt(x.submitted_at)} · ${x.channel}`,
              }}
            />
          </Section>
          <Section title="提交材料" extra={<span className="muted small">按品类要求；核验结果按今天现算</span>}>
            <Materials x={x} />
          </Section>
          {x.signed && (
            <Section title="签约">
              <KV
                items={{
                  服务商分成: x.rate_next ? `${pct(x.rate)}（${x.next_period} 起 ${pct(x.rate_next)}）` : pct(x.rate),
                  在手单上限: x.off_duty.length
                    ? `${x.capacity_now} 单（签约 ${x.capacity}，${x.off_duty.join('、')} 停岗）`
                    : `${x.capacity} 单`,
                  接入方式: o.access_modes[x.access_mode],
                  接入状态: o.access_status[x.access_status],
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline
              items={timeline(x.events, dt).map((t, i, a) =>
                i === a.length - 1 && x.rejected ? { ...t, state: 'bad' } : t,
              )}
            />
          </Section>
        </>
      )}
    </Sheet>
  );
}

/** 按品类要求逐类列出交了什么、核验得怎样 */
function Materials({ x }: { x: ProviderDetail }) {
  const navigate = useNavigate();
  const rows = [
    ...x.required.company.map((kind) => ({ kind, staff: false })),
    ...x.required.staff.map((kind) => ({ kind, staff: true })),
  ];
  return (
    <ul className="list">
      {rows.map(({ kind, staff }) => {
        const cs = x.credentials.filter((c) => c.kind === kind && !!c.holder === staff);
        return (
          <li key={`${kind}${staff}`} style={{ padding: '10px 0', alignItems: 'flex-start' }}>
            <div className="li-main">
              <div className="li-title">
                {kind}
                {staff && <span className="sub small">（从业人员，每人一份）</span>}
              </div>
              {cs.length === 0 && <div className="li-sub warn-text">还没上传</div>}
              {cs.map((c) => (
                <div key={c.id} className="li-sub">
                  <button type="button" className="link" onClick={() => navigate(`/service/qualification?id=${c.id}`)}>
                    {c.holder || '企业证照'}
                  </button>
                  {' · '}
                  {c.expire_on ? `有效期至 ${c.expire_on}` : '长期有效'}
                  {c.note && <span className={c.state === 'ok' ? '' : ' danger-text'}> · {c.note}</span>}
                </div>
              ))}
            </div>
            <div className="stack" style={{ gap: 4, alignItems: 'flex-end' }}>
              {cs.length === 0 ? (
                <Tag tone="soft">未上传</Tag>
              ) : (
                cs.map((c) => <Status key={c.id} map={CERT_STATE} value={c.state} />)
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

interface Form {
  name: string;
  short: string;
  category: string;
  communities: number[];
  legal: string;
  phone: string;
  staff: number;
  credit_code: string;
}

/** 代录申请：线下或电话收集到的入驻意向，由运营先建单，材料等服务商上传 */
function CreateModal({ o, onClose, onDone }: { o: OnboardOptions; onClose: () => void; onDone: (id: number) => void }) {
  const [f, setF] = useState<Form>({
    name: '',
    short: '',
    category: o.categories[0],
    communities: [],
    legal: '',
    phone: '',
    staff: 5,
    credit_code: '',
  });
  const { act } = useAct(() => undefined);
  const ok = f.name.trim().length >= 2 && f.legal.trim() && f.phone.trim().length >= 5 && f.communities.length > 0;
  const need = o.required[f.category];
  return (
    <Modal
      title="代录入驻申请"
      width={620}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!ok}
            onClick={async () => {
              const r = await act<{ id: number }>('/api/onboard/providers', f, '已代录申请，等服务商上传材料');
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            建单
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="申请方名称" required full htmlFor="ob-name">
          <input
            id="ob-name"
            className="input"
            placeholder="营业执照上的全称"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field label="简称" htmlFor="ob-short" help="派单、分润里显示，不填取全称前 8 个字">
          <input
            id="ob-short"
            className="input"
            value={f.short}
            onChange={(e) => setF({ ...f, short: e.target.value })}
          />
        </Field>
        <Field label="服务品类" required htmlFor="ob-cat">
          <select
            id="ob-cat"
            className="select"
            value={f.category}
            onChange={(e) => setF({ ...f, category: e.target.value })}
          >
            {o.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="统一社会信用代码" htmlFor="ob-code" help="18 位；初审时核对">
          <input
            id="ob-code"
            className="input mono"
            maxLength={18}
            value={f.credit_code}
            onChange={(e) => setF({ ...f, credit_code: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="从业人数" htmlFor="ob-staff">
          <input
            id="ob-staff"
            type="number"
            min={1}
            className="input"
            value={f.staff}
            onChange={(e) => setF({ ...f, staff: Math.max(1, Number(e.target.value)) })}
          />
        </Field>
        <Field label="法人" required htmlFor="ob-legal">
          <input
            id="ob-legal"
            className="input"
            value={f.legal}
            onChange={(e) => setF({ ...f, legal: e.target.value })}
          />
        </Field>
        <Field label="联系电话" required htmlFor="ob-phone">
          <input
            id="ob-phone"
            className="input"
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </Field>
        <Field
          label="申请覆盖小区"
          required
          full
          help={`要交的材料：${need.company.join('、')}；从业人员每人一份${need.staff.join('、')}`}
        >
          <MultiChips
            options={o.communities.map((c) => ({ value: c.id, label: c.name }))}
            value={f.communities}
            onChange={(v) => setF({ ...f, communities: v })}
          />
        </Field>
      </div>
    </Modal>
  );
}
