import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { BarChart } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad, useToast } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, type StatusMap, Tag, Timeline } from '../kit';
import { ReasonButton, statusMap, timeline, useAct } from '../live';
import type { DevRow, EcoOptions, ListingDetail, ListingRow } from './ecoKit';

const TONE = { submit: 'soft', review: 'warn', gray: 'warn', live: 'ok', rejected: 'danger', off: 'dim' } as const;
const CHECK: StatusMap = { pass: ['通过', 'ok'], warn: ['警告', 'warn'], fail: ['不通过', 'danger'] };

const stageOf = (x: ListingRow) =>
  x.status === 'rejected' || x.status === 'off' ? x.stopped_at || 'review' : x.status;

function CheckTag({ x }: { x: ListingRow }) {
  if (!x.checks.length) return <span className="muted">—</span>;
  if (x.checks.some((c) => c.result === 'fail')) return <Tag tone="danger">有不通过项</Tag>;
  if (x.checks.some((c) => c.result === 'warn')) return <Tag tone="warn">有警告</Tag>;
  return <Tag tone="ok">全部通过</Tag>;
}

/** 上架审核：第三方开发者提交的智能体，自动检测（真跑样例和规则）→ 人工审核 → 灰度达标 → 正式上架。 */
export default function Listing() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<EcoOptions>('/api/eco/options'));
  const list = useLoad(() => api<ListingRow[]>('/api/eco/listings'));
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.listing_status, TONE);
  const stages: Stage[] = Object.entries(o.listing_stages).map(([value, label]) => ({ value, label }));
  const done = rows.filter((x) => x.status !== 'submit');
  return (
    <>
      <ListPage
        live
        title="上架审核"
        sub="第三方开发者提交的智能体：系统先拿它的提示词、样例问答、申请的权限按规则自动检测，不通过直接驳回；通过的人工审核后先在 1～2 个小区灰度，达标才正式上架"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 模拟开发者提交
            </button>
          )
        }
        stages={stages}
        stageOf={stageOf}
        flowTitle="上架流程"
        stats={[
          {
            label: '待处理',
            value: rows.filter((x) => ['submit', 'review'].includes(x.status)).length,
            unit: '个',
            foot: `待检测 ${rows.filter((x) => x.status === 'submit').length} · 待人工审核 ${rows.filter((x) => x.status === 'review').length}`,
          },
          {
            label: '灰度中',
            value: rows.filter((x) => x.status === 'gray').length,
            unit: '个',
            foot: `已达标可上架 ${rows.filter((x) => x.status === 'gray' && x.gray.ok).length} 个`,
          },
          {
            label: '已上架',
            value: rows.filter((x) => x.status === 'live').length,
            unit: '个',
            foot: `开发者冻结暂停 ${rows.filter((x) => x.paused && x.status === 'live').length} 个`,
          },
          {
            label: '驳回率',
            value: done.length
              ? `${Math.round((rows.filter((x) => x.status === 'rejected').length / done.length) * 100)}%`
              : '—',
            foot: '按已检测过的算',
          },
        ]}
        before={
          <Card title="放行条件" hint="后端按这些规则拦">
            <KV
              items={{
                提交: `开发者要签了协议、没冻结、信用分 ≥ ${o.credit_min}；至少 3 条样例问答`,
                自动检测: `安全（提示词没有越狱话术）、隐私（样例回答不出现手机号身份证银行卡）、敏感话题（命中敏感词的要转人工或拒答）、权限（不超出类别范围）、评测分（<${o.eval_fail} 不通过，<${o.eval_pass} 警告）；有不通过项系统直接驳回，隐私 / 越权 / 注入扣开发者信用分`,
                人工审核: `有警告项要写放行理由；选 1～${o.gray.max} 个小区灰度`,
                正式上架: `灰度满 ${o.gray.days} 天、调用 ≥ ${o.gray.min_calls} 次、差评率 ≤ ${o.gray.max_bad * 100}%`,
                调用量: '灰度、上架后的调用是模拟流量，每天补生成到昨天',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'todo', label: '待处理', filter: (x: ListingRow) => ['submit', 'review'].includes(x.status) },
          { value: 'gray', label: '灰度中', filter: (x: ListingRow) => x.status === 'gray' },
          { value: 'paid', label: '付费', filter: (x: ListingRow) => x.pricing !== 'free' },
          {
            value: 'rejected',
            label: '驳回 / 下架',
            filter: (x: ListingRow) => ['rejected', 'off'].includes(x.status),
          },
        ]}
        search={(x) => `${x.no} ${x.name} ${x.developer}`}
        searchHint="搜智能体、开发者"
        rows={rows}
        onRow={(x) => setSp({ id: String(x.id) }, { replace: true })}
        columns={[
          {
            title: '智能体',
            render: (x) => (
              <>
                <span className="cell-title">{x.name}</span>
                <span className="cell-sub">
                  {x.version} · {x.category}
                </span>
              </>
            ),
          },
          { title: '开发者', render: (x) => <span className="sub">{x.developer}</span> },
          { title: '适用', render: (x) => x.roles.map((r) => o.roles[r]).join('、'), nowrap: true },
          { title: '收费', render: (x) => x.pricing_text, nowrap: true },
          { title: '检测', render: (x) => <CheckTag x={x} /> },
          {
            title: '近 30 天调用',
            render: (x) => (x.calls_30d ? x.calls_30d.toLocaleString('zh-CN') : <span className="muted">—</span>),
            align: 'r',
          },
          { title: '提交', render: (x) => <span className="muted">{dt(x.submitted_at)}</span>, nowrap: true },
          {
            title: '状态',
            render: (x) => (
              <>
                <Status map={S} value={x.status} />
                {x.paused && <span className="cell-sub danger-text">开发者冻结，已暂停</span>}
                {x.status === 'gray' && x.gray.ok && <span className="cell-sub">已达标</span>}
              </>
            ),
          },
        ]}
      />
      {open && (
        <ListingSheet id={open} o={o} S={S} onClose={() => setSp({}, { replace: true })} changed={list.reload} />
      )}
      {creating && (
        <SubmitModal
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

function ListingSheet({
  id,
  o,
  S,
  onClose,
  changed,
}: {
  id: number;
  o: EcoOptions;
  S: StatusMap;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const d = useLoad(() => api<ListingDetail>(`/api/eco/listings/${id}`), [id]);
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const [modal, setModal] = useState<'gray' | 'off' | null>(null);
  const x = d.data;
  const path = (a: string) => `/api/eco/listings/${id}/${a}`;
  const stages: Stage[] = Object.entries(o.listing_stages).map(([value, label]) => ({ value, label }));
  return (
    <Sheet
      title={x?.name ?? '智能体'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={S} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/eco/developers?id=${x.developer_id}`)}>
              看开发者
            </button>
            {me.can_write && ['review', 'gray'].includes(x.status) && (
              <ReasonButton
                label="驳回"
                title={`驳回「${x.name}」`}
                text="驳回后开发者在门户看到原因，改完可以重新提交（版本号 +1）。"
                need="驳回原因"
                danger
                onOk={(note) => act(path('reject'), { note }, '已驳回，开发者会收到通知')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'submit' && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  act<{ passed: boolean }>(path('scan'), {}, '').then(
                    (r) => r && toast(r.passed ? '检测通过，转人工审核' : '检测不通过，系统已驳回', !r.passed),
                  )
                }
              >
                立即自动检测
              </button>
            )}
            {me.can_write && x.status === 'review' && (
              <button className="btn primary" onClick={() => setModal('gray')}>
                通过，开始灰度
              </button>
            )}
            {me.can_write && x.status === 'gray' && (
              <button
                className="btn primary"
                disabled={busy || !x.gray.ok}
                title={x.gray.ok ? undefined : '灰度还没达标'}
                onClick={() => act(path('live'), {}, '已正式上架，所有开通 AI 的小区可用')}
              >
                正式上架
              </button>
            )}
            {me.can_write && ['live', 'gray'].includes(x.status) && (
              <button className="btn danger" onClick={() => setModal('off')}>
                下架
              </button>
            )}
            {me.can_write && ['rejected', 'off'].includes(x.status) && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act(path('resubmit'), {}, '开发者已按意见修改重新提交，5 分钟内自动检测')}
              >
                模拟开发者修改后重新提交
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
          <Section title="走到哪一步">
            <FlowStrip stages={stages} current={stageOf(x)} failed={['rejected', 'off'].includes(x.status)} />
            {x.opinion && ['rejected', 'off'].includes(x.status) && (
              <div className="notice-bar danger mt">
                {x.status === 'off' ? '下架原因' : '驳回原因'}：{x.opinion}
              </div>
            )}
            {x.paused && <div className="notice-bar danger mt">开发者账号已冻结，这个智能体在所有小区暂停</div>}
            {x.status === 'submit' && <div className="notice-bar mt">排队检测中，提交 5 分钟后系统自动检测</div>}
          </Section>
          <Section title="基本信息">
            <KV
              items={{
                申请单号: <span className="mono">{x.no}</span>,
                开发者: x.developer,
                类别: x.category,
                版本: x.version,
                适用角色: x.roles.map((r) => o.roles[r]).join('、'),
                收费: x.pricing_text,
                分成类别: x.revenue_class ? o.classes[x.revenue_class] : '免费，不分成',
                模型: o.models[x.model] ?? x.model,
                提交时间: dt(x.submitted_at),
                ...(x.gray_communities.length ? { 灰度小区: x.gray_communities.join('、') } : {}),
                ...(x.status === 'live' ? { 在用小区: `${x.serving} 个` } : {}),
              }}
            />
          </Section>
          <Section title="自动检测">
            {x.checks.length ? (
              <Card flush>
                <table className="table">
                  <tbody>
                    {x.checks.map((c) => (
                      <tr key={c.key}>
                        <td className="nowrap">{o.checks[c.key]}</td>
                        <td className="sub">{c.note}</td>
                        <td className="r">
                          <Status map={CHECK} value={c.result} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            ) : (
              <p className="muted small">还没检测</p>
            )}
          </Section>
          <Section title="申请的权限" extra={<span className="muted small">红色是「{x.category}」用不到的</span>}>
            <div className="chips">
              {x.perms.map((p) => (
                <Tag key={p} tone={x.allowed.includes(p) ? 'soft' : 'danger'}>
                  {o.perms[p]}
                  {!x.allowed.includes(p) && '（越权）'}
                </Tag>
              ))}
            </div>
          </Section>
          <Section title={`样例问答（${x.samples.length}）`}>
            <ul className="list">
              {x.samples.map((s) => (
                <li key={s.q}>
                  <div className="li-main">
                    <div className="li-title">问：{s.q}</div>
                    <div className="sub" style={{ marginTop: 2 }}>
                      答：{s.a}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {x.prompt && <p className="muted small mt">提示词：{x.prompt}</p>}
          </Section>
          {x.gray_at && (
            <Section title="灰度表现" extra={<span className="muted small">模拟流量</span>}>
              <table className="table">
                <tbody>
                  {x.gray.checks.map((c) => (
                    <tr key={c.name}>
                      <td>{c.name}</td>
                      <td className="r">{c.value}</td>
                      <td className="r">
                        <Tag tone={c.ok ? 'ok' : 'warn'}>{c.ok ? '达标' : '未达标'}</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          {x.daily.length > 0 && (
            <Section title="每天调用（近 30 天）">
              <BarChart
                data={x.daily.map((v) => ({ label: v.day.slice(5), calls: v.calls }))}
                x="label"
                y="calls"
                label="调用"
                height={150}
                highlightLast
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, (v) => dt(v))} />
          </Section>
        </>
      )}
      {x && modal === 'gray' && (
        <GrayModal
          x={x}
          o={o}
          onClose={() => setModal(null)}
          onOk={(communities, note) => act(path('approve'), { communities, note }, '已开始灰度试运行')}
        />
      )}
      {x && modal === 'off' && (
        <OffModal
          x={x}
          onClose={() => setModal(null)}
          onOk={(note, violation) =>
            act(path('off'), { note, violation }, violation ? '已下架，并扣了开发者信用分' : '已下架')
          }
        />
      )}
    </Sheet>
  );
}

function GrayModal({
  x,
  o,
  onClose,
  onOk,
}: {
  x: ListingDetail;
  o: EcoOptions;
  onClose: () => void;
  onOk: (c: number[], note: string) => Promise<unknown>;
}) {
  const on = o.communities.filter((c) => c.on);
  const [pick, setPick] = useState<number[]>(on.slice(0, 1).map((c) => c.id));
  const [note, setNote] = useState('');
  const warn = x.checks.filter((c) => c.result === 'warn');
  return (
    <Modal
      title="审核通过，选灰度小区"
      width={500}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!pick.length || pick.length > o.gray.max || (warn.length > 0 && !note.trim())}
            onClick={async () => {
              if ((await onOk(pick, note)) !== undefined) close();
            }}
          >
            开始灰度
          </button>
        </>
      )}
    >
      <div className="stack">
        <p className="sub">
          先在 1～{o.gray.max} 个小区试运行；满 {o.gray.days} 天、调用 ≥ {o.gray.min_calls} 次、差评率 ≤{' '}
          {o.gray.max_bad * 100}% 才能正式上架。
        </p>
        <MultiChips options={on.map((c) => ({ value: c.id, label: c.name }))} value={pick} onChange={setPick} />
        {warn.length > 0 && (
          <Field
            label="放行理由"
            required
            full
            htmlFor="gr-note"
            help={`有警告：${warn.map((c) => `${o.checks[c.key]}（${c.note}）`).join('；')}`}
          >
            <textarea
              id="gr-note"
              className="textarea"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}

function OffModal({
  x,
  onClose,
  onOk,
}: {
  x: ListingDetail;
  onClose: () => void;
  onOk: (note: string, violation: boolean) => Promise<unknown>;
}) {
  const [note, setNote] = useState('');
  const [violation, setViolation] = useState(false);
  return (
    <Modal
      title={`下架「${x.name}」`}
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn danger"
            disabled={!note.trim()}
            onClick={async () => {
              if ((await onOk(note, violation)) !== undefined) close();
            }}
          >
            下架
          </button>
        </>
      )}
    >
      <div className="stack">
        <p className="sub">下架后所有小区立即停用，开发者会收到通知；改完可以重新提交。</p>
        <Field label="下架原因" required full htmlFor="off-note">
          <textarea
            id="off-note"
            className="textarea"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={violation} onChange={(e) => setViolation(e.target.checked)} />
          <span>是违规下架（扣开发者 20 分信用分）</span>
        </label>
      </div>
    </Modal>
  );
}

const SAMPLE = '这周末有什么活动|周六上午有亲子手工课。\n怎么报名|在小程序活动页报名。\n要带什么|带上身份证就行。';

/** 模拟开发者在门户提交上架申请（可以故意填有问题的样例，看自动检测怎么拦） */
function SubmitModal({ o, onClose, onDone }: { o: EcoOptions; onClose: () => void; onDone: (id: number) => void }) {
  const devs = useLoad(() => api<DevRow[]>('/api/eco/developers'));
  const ready = (devs.data ?? []).filter((d) => !d.submit_block);
  const [v, setV] = useState({
    developer_id: 0,
    name: '',
    category: o.categories[0],
    roles: ['resident'],
    pricing: 'free',
    price: '',
    perms: ['kb'],
    model: Object.keys(o.models)[0],
    eval_score: '85',
    prompt: '',
    samples: SAMPLE,
  });
  const { act, busy } = useAct(() => undefined);
  const dev = v.developer_id || ready[0]?.id || 0;
  const samples = v.samples
    .split('\n')
    .map((l) => l.split('|'))
    .filter((p) => p.length >= 2)
    .map(([q, ...a]) => ({ q: q.trim(), a: a.join('|').trim() }));
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  return (
    <Modal
      title="模拟开发者提交上架"
      width={640}
      onClose={onClose}
      footer={(close) => (
        <>
          <span className="muted small">提交后 5 分钟内系统自动检测</span>
          <div className="grow" />
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !dev || !v.name.trim()}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/eco/listings',
                {
                  ...v,
                  developer_id: dev,
                  price: Number(v.price) || 0,
                  eval_score: Number(v.eval_score) || 0,
                  samples,
                },
                '已提交，等自动检测',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            提交
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="开发者" required htmlFor="ls-dev" help="只列能提交的（签了协议、没冻结、信用分够）">
          <select
            id="ls-dev"
            className="select"
            value={dev}
            onChange={(e) => set('developer_id', Number(e.target.value))}
          >
            {ready.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}（信用分 {d.credit}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="智能体名称" required htmlFor="ls-name">
          <input id="ls-name" className="input" value={v.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field
          label="类别"
          required
          htmlFor="ls-cat"
          help={`能申请：${o.category_perms[v.category].map((p) => o.perms[p]).join('、')}`}
        >
          <select id="ls-cat" className="select" value={v.category} onChange={(e) => set('category', e.target.value)}>
            {o.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="模型" htmlFor="ls-model">
          <select id="ls-model" className="select" value={v.model} onChange={(e) => set('model', e.target.value)}>
            {Object.entries(o.models).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="收费" htmlFor="ls-pricing">
          <select id="ls-pricing" className="select" value={v.pricing} onChange={(e) => set('pricing', e.target.value)}>
            {Object.entries(o.pricing_kinds).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="价格（元）" htmlFor="ls-price">
          <input
            id="ls-price"
            className="input"
            inputMode="decimal"
            disabled={v.pricing === 'free'}
            value={v.pricing === 'free' ? '' : v.price}
            onChange={(e) => set('price', e.target.value)}
          />
        </Field>
        <Field label="适用角色" full>
          <MultiChips
            options={Object.entries(o.roles).map(([k, n]) => ({ value: k, label: n }))}
            value={v.roles}
            onChange={(r) => set('roles', r)}
          />
        </Field>
        <Field label="申请的权限" full>
          <MultiChips
            options={Object.entries(o.perms).map(([k, n]) => ({ value: k, label: n }))}
            value={v.perms}
            onChange={(r) => set('perms', r)}
          />
        </Field>
        <Field label="评测分（模拟评测结果）" htmlFor="ls-eval">
          <input
            id="ls-eval"
            className="input"
            inputMode="numeric"
            value={v.eval_score}
            onChange={(e) => set('eval_score', e.target.value)}
          />
        </Field>
        <Field label="提示词" htmlFor="ls-prompt">
          <input id="ls-prompt" className="input" value={v.prompt} onChange={(e) => set('prompt', e.target.value)} />
        </Field>
        <Field
          label="样例问答（每行「问|答」，至少 3 条）"
          full
          htmlFor="ls-samples"
          help={`识别到 ${samples.length} 条`}
        >
          <textarea
            id="ls-samples"
            className="textarea"
            rows={4}
            value={v.samples}
            onChange={(e) => set('samples', e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}
