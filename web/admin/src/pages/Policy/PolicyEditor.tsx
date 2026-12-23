import { ArrowLeft, ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type {
  ConditionField,
  ConditionRow,
  PolicyDetail,
  PolicyInput,
  PolicyMeta,
  PolicyStatus,
} from '../../api/policy';
import {
  ActionBar,
  Badge,
  Card,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import { STATUS_TONE } from './status';

/** 北京时间的今天，YYYY-MM-DD */
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

const blank = (): PolicyInput => ({
  code: '',
  name: '',
  audience: '居民',
  topic: '',
  summary: '',
  eligibility: '',
  exclusive: '',
  benefit: '',
  amount: null,
  payout: '',
  time_limit: '',
  effective_from: '',
  effective_to: '',
  apply_from: '',
  apply_to: '',
  region: '',
  issuer: '',
  doc_no: '',
  source: '',
  url: '',
  validity: '',
  compiled_by: '',
  compiled_on: today(),
  review: '',
  status: '草稿',
  conditions: [],
  materials: [],
  channels: [],
});

const fromDetail = (d: PolicyDetail): PolicyInput => ({
  code: d.code,
  name: d.name,
  audience: d.audience,
  topic: d.topic,
  summary: d.summary,
  eligibility: d.eligibility,
  exclusive: d.exclusive,
  benefit: d.benefit,
  amount: d.amount,
  payout: d.payout,
  time_limit: d.time_limit,
  effective_from: d.effective_from,
  effective_to: d.effective_to ?? '',
  apply_from: d.apply_from ?? '',
  apply_to: d.apply_to ?? '',
  region: d.region,
  issuer: d.issuer,
  doc_no: d.doc_no,
  source: d.source,
  url: d.url,
  validity: d.validity,
  compiled_by: d.compiled_by,
  compiled_on: d.compiled_on,
  review: d.review,
  status: d.status,
  conditions: d.condition_rows,
  materials: d.material_rows,
  channels: d.channel_rows,
});

/** 录入、修改一条政策（B2-38），含结构化条件（B2-41）、材料、渠道和上下架。 */
export default function PolicyEditor({
  meta,
  id,
  onBack,
}: {
  meta: PolicyMeta;
  id: number | null;
  onBack: () => void;
}) {
  const [detail, reload, error] = useLoad(
    () => (id ? api<PolicyDetail>(`/api/policies/${id}`) : Promise.resolve(null)),
    [id],
  );
  if (id && error)
    return (
      <div className="page pol-page">
        <PageHead title="政策" sub={`没找到这条政策：${error}`} actions={<BackButton onBack={onBack} />} />
      </div>
    );
  if (id && !detail) return <Loading />;
  // 保存后详情的 updated_at 变了，表单按新数据重新初始化
  return (
    <EditorForm
      key={detail?.updated_at ?? 'new'}
      meta={meta}
      detail={detail ?? null}
      onBack={onBack}
      onSaved={reload}
    />
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button className="btn" onClick={onBack}>
      <ArrowLeft size={15} />
      返回政策列表
    </button>
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function EditorForm({
  meta,
  detail,
  onBack,
  onSaved,
}: {
  meta: PolicyMeta;
  detail: PolicyDetail | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [, setParams] = useSearchParams();
  const initial = detail ? fromDetail(detail) : blank();
  const [f, setF] = useState<PolicyInput>(initial);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'publish' | 'unpublish' | 'delete' | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const set = <K extends keyof PolicyInput>(key: K, value: PolicyInput[K]) => setF((x) => ({ ...x, [key]: value }));
  const fields = meta.fields[f.audience] ?? [];
  const prefix = f.audience === '企业' ? 'E' : 'R';

  const need = (key: keyof PolicyInput, label: string) => !String(f[key] ?? '').trim() && `请填写${label}`;
  const v = useValidation({
    code:
      need('code', '编号') ||
      (!new RegExp(`^${prefix}\\d{4}$`).test(f.code) && `${f.audience}政策编号是 ${prefix} 加 4 位数字`),
    name: need('name', '名称'),
    topic: need('topic', '主题'),
    summary: need('summary', '一句话'),
    eligibility: need('eligibility', '对象条件'),
    benefit: need('benefit', '补贴标准'),
    region: need('region', '区域'),
    effective_from: need('effective_from', '生效日期'),
    effective_to: f.effective_to && f.effective_to < f.effective_from && '失效日期早于生效日期',
    apply_to: Boolean(f.apply_from) !== Boolean(f.apply_to) && '申报开始和截止要么都填，要么都不填',
    issuer: need('issuer', '发文机关'),
    source: need('source', '来源'),
    url: need('url', '原文链接') || (!/^https?:\/\//.test(f.url) && '要以 http:// 或 https:// 开头'),
    validity: need('validity', '有效性依据'),
    compiled_by: need('compiled_by', '整理人'),
    compiled_on: !DATE.test(f.compiled_on) && '请选整理日期',
    conditions: f.conditions.some((c) => conditionProblem(c, fields)) && '有条件没填完整，见上面标红的行',
    materials: f.materials.some((m) => !m.name.trim()) && '材料要写名称',
    channels: f.channels.some((c) => !c.name.trim() || !c.mode) && '渠道要选方式、写名称',
  });

  const save = async (status?: PolicyStatus) => {
    if (!v.check()) {
      toast('有几项没填好，见标红的地方', 'err');
      return;
    }
    setBusy(true);
    setServerErrors([]);
    try {
      const body = { ...f, status: status ?? f.status };
      if (detail) {
        await api(`/api/policies/${detail.id}`, { method: 'PUT', json: body });
        toast('已保存');
        onSaved();
      } else {
        const created = await api<PolicyDetail>('/api/policies', { method: 'POST', json: body });
        toast('已新建');
        setParams({ id: String(created.id) });
      }
    } catch (e) {
      setServerErrors((e as Error).message.split('；'));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (status: PolicyStatus, review?: string) => {
    if (!detail) return;
    setBusy(true);
    try {
      const r = await api<{ pushed?: number }>(`/api/policies/${detail.id}/status`, {
        method: 'POST',
        json: { status, review },
      });
      // 上架时同步推送给匹配且授权过信息的居民（B4-40）
      toast(r.pushed ? `已改成「${status}」，推送给 ${r.pushed} 位符合条件的居民` : `已改成「${status}」`);
      setDialog(null);
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!detail) return;
    try {
      await api(`/api/policies/${detail.id}`, { method: 'DELETE' });
      toast('已删除');
      onBack();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const next = detail ? meta.status_flow[detail.status] : [];
  const statusLabel = (to: PolicyStatus) =>
    ({ 待核对: detail?.status === '下架' ? '改回待核对' : '提交核对', 上架: '上架…', 草稿: '退回草稿', 下架: '下架…' })[
      to
    ];

  return (
    <div className="page pol-page pol-edit">
      <PageHead
        title={detail ? `${detail.code} ${detail.name}` : '新建政策'}
        sub={
          detail ? (
            <span className="pol-head-sub">
              <Badge tone={STATUS_TONE[detail.status]} dot>
                {detail.status}
              </Badge>
              {detail.review && <span>核对：{detail.review}</span>}
              <a href={detail.url} target="_blank" rel="noreferrer">
                原文 <ExternalLink size={12} />
              </a>
            </span>
          ) : (
            '按 docs/policy.md 的格式录入，带 * 的必填；保存后核对通过再上架'
          )
        }
        actions={
          <>
            <BackButton onBack={onBack} />
            {next.map((to) => (
              <button
                key={to}
                className={`btn${to === '上架' ? ' primary' : ''}`}
                disabled={busy || dirty}
                title={dirty ? '先保存修改' : undefined}
                onClick={() =>
                  to === '上架' ? setDialog('publish') : to === '下架' ? setDialog('unpublish') : changeStatus(to)
                }
              >
                {statusLabel(to)}
              </button>
            ))}
            {detail && (detail.status === '草稿' || detail.status === '待核对') && (
              <button className="icon-btn" title="删除" aria-label="删除" onClick={() => setDialog('delete')}>
                <Trash2 size={16} />
              </button>
            )}
          </>
        }
      />

      <Card title="基本信息">
        <div className="form-grid three">
          <Field label="对象" required hint={detail ? '编号定了对象，不能再改' : undefined}>
            <select
              className="input"
              value={f.audience}
              disabled={Boolean(detail)}
              onChange={(e) => setF({ ...f, audience: e.target.value, topic: '', conditions: [] })}
            >
              {meta.audiences.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </Field>
          <Field label="编号" required error={v.err('code')} hint={detail ? '编号不能改' : `${prefix} 加 4 位数字`}>
            <input
              className="input mono-soft"
              value={f.code}
              maxLength={5}
              disabled={Boolean(detail)}
              placeholder={`${prefix}0001`}
              onChange={(e) => set('code', e.target.value.toUpperCase())}
            />
          </Field>
          <Field label="主题" required error={v.err('topic')}>
            <select className="input" value={f.topic} onChange={(e) => set('topic', e.target.value)}>
              <option value="">请选择</option>
              {meta.topics[f.audience]?.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="名称" required error={v.err('name')} hint="政策正式名称，居民端列表显示这一项">
            <input className="input" value={f.name} maxLength={40} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="一句话" required error={v.err('summary')} hint="给谁、给什么，居民端列表的副标题">
            <input
              className="input"
              value={f.summary}
              maxLength={40}
              onChange={(e) => set('summary', e.target.value)}
            />
          </Field>
          <Field label="区域" required error={v.err('region')}>
            <select className="input" value={f.region} onChange={(e) => set('region', e.target.value)}>
              <option value="">请选择</option>
              {meta.regions.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <Card title="条件与标准">
        <div className="form-grid">
          <Field
            label="对象条件"
            required
            wide
            error={v.err('eligibility')}
            hint="原文里的申请条件，照抄或压缩，不改意思"
          >
            <textarea
              className="input"
              rows={4}
              value={f.eligibility}
              onChange={(e) => set('eligibility', e.target.value)}
            />
          </Field>
          <Field label="补贴标准" required wide error={v.err('benefit')} hint="原文的金额或比例，分档的逐档写">
            <textarea className="input" rows={3} value={f.benefit} onChange={(e) => set('benefit', e.target.value)} />
          </Field>
          <Field label="不能同时享受" wide hint="原文写了互斥的同类待遇就写，没有留空">
            <input className="input" value={f.exclusive} onChange={(e) => set('exclusive', e.target.value)} />
          </Field>
        </div>
        <div className="form-grid three">
          <Field label="金额（元）" hint="写成一个数的写最高一档，写不成的留空">
            <input
              className="input"
              inputMode="numeric"
              value={f.amount ?? ''}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '');
                set('amount', digits ? Number(digits) : null);
              }}
            />
          </Field>
          <Field label="发放方式">
            <select className="input" value={f.payout} onChange={(e) => set('payout', e.target.value)}>
              <option value="">不填</option>
              {meta.payouts.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label="办理时限">
            <input
              className="input"
              value={f.time_limit}
              maxLength={100}
              placeholder="如 15 个工作日"
              onChange={(e) => set('time_limit', e.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card
        title="结构化条件"
        extra={<span className="card-extra">匹配引擎逐行比对；比对不了的（如「家庭确有困难」）只写在对象条件里</span>}
      >
        <ConditionRows
          rows={f.conditions}
          fields={fields}
          ops={meta.ops}
          showErrors={Boolean(v.err('conditions'))}
          onChange={(rows) => set('conditions', rows)}
        />
        {v.err('conditions') && <p className="field-error">{v.err('conditions')}</p>}
      </Card>

      <div className="pol-stack">
        <Card title="申请材料">
          <Rows
            rows={f.materials}
            blankRow={{ name: '', copies: '', note: '', needed_when: '' }}
            addLabel="加一项材料"
            empty="还没有材料"
            onChange={(rows) => set('materials', rows)}
            render={(m, put) => (
              <>
                <input
                  className="input sm grow"
                  placeholder="名称 *"
                  value={m.name}
                  maxLength={100}
                  onChange={(e) => put({ ...m, name: e.target.value })}
                />
                <input
                  className="input sm"
                  placeholder="份数"
                  value={m.copies}
                  maxLength={40}
                  onChange={(e) => put({ ...m, copies: e.target.value })}
                />
                <input
                  className="input sm"
                  placeholder="何时需要，如 代办时"
                  value={m.needed_when}
                  maxLength={60}
                  onChange={(e) => put({ ...m, needed_when: e.target.value })}
                />
              </>
            )}
          />
          {v.err('materials') && <p className="field-error">{v.err('materials')}</p>}
        </Card>
        <Card title="办理渠道">
          <Rows
            rows={f.channels}
            blankRow={{ mode: '线下', name: '', address: '', phone: '' }}
            addLabel="加一种渠道"
            empty="还没有办理渠道，没有渠道不能上架"
            onChange={(rows) => set('channels', rows)}
            render={(c, put) => (
              <>
                <select className="input sm" value={c.mode} onChange={(e) => put({ ...c, mode: e.target.value })}>
                  {meta.channel_modes.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <input
                  className="input sm grow"
                  placeholder="名称 *，如 社区党群服务中心"
                  value={c.name}
                  maxLength={120}
                  onChange={(e) => put({ ...c, name: e.target.value })}
                />
                <input
                  className="input sm"
                  placeholder="地址或链接"
                  value={c.address}
                  maxLength={300}
                  onChange={(e) => put({ ...c, address: e.target.value })}
                />
                <input
                  className="input sm pol-phone"
                  placeholder="电话"
                  value={c.phone}
                  maxLength={40}
                  onChange={(e) => put({ ...c, phone: e.target.value })}
                />
              </>
            )}
          />
          {v.err('channels') && <p className="field-error">{v.err('channels')}</p>}
        </Card>
      </div>

      <Card title="来源与有效期">
        <div className="form-grid three">
          <Field label="生效日期" required error={v.err('effective_from')}>
            <input
              className="input"
              type="date"
              value={f.effective_from}
              onChange={(e) => set('effective_from', e.target.value)}
            />
          </Field>
          <Field label="失效日期" error={v.err('effective_to')} hint="长期有效或原文没写的留空">
            <input
              className="input"
              type="date"
              value={f.effective_to}
              onChange={(e) => set('effective_to', e.target.value)}
            />
          </Field>
          <Field label="申报时间" error={v.err('apply_to')} hint="原文规定了申报窗口才填">
            <span className="pol-range">
              <input
                className="input"
                type="date"
                value={f.apply_from}
                onChange={(e) => set('apply_from', e.target.value)}
              />
              <input
                className="input"
                type="date"
                value={f.apply_to}
                onChange={(e) => set('apply_to', e.target.value)}
              />
            </span>
          </Field>
          <Field label="发文机关" required error={v.err('issuer')}>
            <input className="input" value={f.issuer} maxLength={60} onChange={(e) => set('issuer', e.target.value)} />
          </Field>
          <Field label="文号">
            <input className="input" value={f.doc_no} maxLength={60} onChange={(e) => set('doc_no', e.target.value)} />
          </Field>
          <Field label="来源" required error={v.err('source')} hint="docs/policy.md 第 1 节的来源编号">
            <select className="input" value={f.source} onChange={(e) => set('source', e.target.value)}>
              <option value="">请选择</option>
              {meta.sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="原文链接" required wide error={v.err('url')} hint="必须是来源清单里的官网">
            <input className="input" value={f.url} maxLength={500} onChange={(e) => set('url', e.target.value)} />
          </Field>
          <Field label="有效性依据" required wide error={v.err('validity')} hint="为什么判定现行有效">
            <textarea className="input" rows={3} value={f.validity} onChange={(e) => set('validity', e.target.value)} />
          </Field>
          <Field label="整理人" required error={v.err('compiled_by')}>
            <input
              className="input"
              value={f.compiled_by}
              maxLength={20}
              onChange={(e) => set('compiled_by', e.target.value)}
            />
          </Field>
          <Field label="整理日期" required error={v.err('compiled_on')}>
            <input
              className="input"
              type="date"
              value={f.compiled_on}
              onChange={(e) => set('compiled_on', e.target.value)}
            />
          </Field>
          <Field label="核对" hint="谁、哪天核对的；上架前必填">
            <input
              className="input"
              value={f.review}
              maxLength={200}
              placeholder="如 汉阳街道 2026-11-20 已核对"
              onChange={(e) => set('review', e.target.value)}
            />
          </Field>
        </div>
      </Card>

      {serverErrors.length > 0 && (
        <div className="pol-errors" role="alert">
          <strong>没保存，有 {serverErrors.length} 处不对：</strong>
          <ul>
            {serverErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <ActionBar
        note={
          dirty
            ? '有修改还没保存'
            : detail
              ? `最后修改 ${detail.updated_at.slice(0, 16).replace('T', ' ')}`
              : '保存为草稿后可以接着改；整理完提交核对'
        }
      >
        {detail ? (
          <button className="btn primary" disabled={busy || !dirty} onClick={() => save()}>
            {busy ? '正在保存…' : '保存修改'}
          </button>
        ) : (
          <>
            <button className="btn" disabled={busy} onClick={() => save('草稿')}>
              存为草稿
            </button>
            <button className="btn primary" disabled={busy} onClick={() => save('待核对')}>
              保存并提交核对
            </button>
          </>
        )}
      </ActionBar>

      <Presence>
        {dialog === 'publish' && detail && (
          <PublishDialog
            detail={detail}
            busy={busy}
            onClose={() => setDialog(null)}
            onConfirm={(r) => changeStatus('上架', r)}
          />
        )}
      </Presence>
      <Presence>
        {dialog === 'unpublish' && detail && (
          <ConfirmDialog
            title="下架这条政策？"
            confirm="下架"
            danger
            onClose={() => setDialog(null)}
            onConfirm={() => changeStatus('下架')}
          >
            下架后居民端、企业端不再显示，下次「写入知识库」时会从知识库里清掉。要重新上架，先改回待核对、再核对一次。
          </ConfirmDialog>
        )}
      </Presence>
      <Presence>
        {dialog === 'delete' && detail && (
          <ConfirmDialog
            title={`删除 ${detail.code}？`}
            confirm="删除"
            danger
            onClose={() => setDialog(null)}
            onConfirm={remove}
          >
            删除后编号 {detail.code} 不要再给别的政策用。上架过的政策不能删，只能下架。
          </ConfirmDialog>
        )}
      </Presence>
    </div>
  );
}

/** 一行条件有没有填完整（前端只查填没填；值合不合字段由后端按 docs/rules/policy.md 查）。 */
function conditionProblem(c: ConditionRow, fields: ConditionField[]): string | null {
  const field = fields.find((x) => x.name === c.field);
  if (!field) return '选字段';
  if (!field.ops.includes(c.op)) return '选比较';
  if (!c.value.trim() && c.op !== '有' && c.op !== '没有') return '填值';
  return null;
}

function ConditionRows({
  rows,
  fields,
  ops,
  showErrors,
  onChange,
}: {
  rows: ConditionRow[];
  fields: ConditionField[];
  ops: Record<string, string>;
  showErrors: boolean;
  onChange: (rows: ConditionRow[]) => void;
}) {
  const put = (i: number, row: ConditionRow) => onChange(rows.map((r, j) => (j === i ? row : r)));
  const add = () => onChange([...rows, { group_no: '', field: '', op: '', value: '', note: '' }]);
  return (
    <>
      {rows.length > 0 && (
        <div className="pol-cond-wrap">
          <table className="table compact pol-cond">
            <thead>
              <tr>
                <th title="同一组号的几行是「或者」，满足一行即可；不填组号的行都要满足">组</th>
                <th>字段</th>
                <th>比较</th>
                <th>值</th>
                <th>说明</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => {
                const field = fields.find((x) => x.name === c.field);
                const problem = showErrors && conditionProblem(c, fields);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 条件行没有 id，增删都按位置，下标就是它的身份
                  <tr key={i} className={problem ? 'imp-err' : ''}>
                    <td>
                      <input
                        className="input sm pol-group"
                        value={c.group_no}
                        maxLength={10}
                        placeholder="—"
                        onChange={(e) => put(i, { ...c, group_no: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="input sm"
                        value={c.field}
                        onChange={(e) => {
                          const nf = fields.find((x) => x.name === e.target.value);
                          put(i, { ...c, field: e.target.value, op: nf?.ops[0] ?? '', value: '' });
                        }}
                      >
                        <option value="">选字段</option>
                        {fields.map((x) => (
                          <option key={x.name}>{x.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        className="input sm"
                        value={c.op}
                        disabled={!field}
                        onChange={(e) => put(i, { ...c, op: e.target.value, value: '' })}
                      >
                        {field?.ops.map((o) => (
                          <option key={o} value={o} title={ops[o]}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="pol-value">
                      {field && (
                        <ValueInput
                          field={field}
                          op={c.op}
                          value={c.value}
                          onChange={(value) => put(i, { ...c, value })}
                        />
                      )}
                      {problem && <span className="field-error">{problem}</span>}
                    </td>
                    <td>
                      <input
                        className="input sm"
                        value={c.note}
                        maxLength={200}
                        placeholder="原文怎么说"
                        onChange={(e) => put(i, { ...c, note: e.target.value })}
                      />
                    </td>
                    <td className="r">
                      <button
                        className="icon-btn"
                        title="删掉这行"
                        aria-label="删掉这行"
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                      >
                        <X size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 0 && <p className="muted pol-empty">还没有结构化条件，匹配引擎会把这条政策当作「请自己确认」</p>}
      <button className="btn sm" onClick={add}>
        <Plus size={14} />
        加一条条件
      </button>
    </>
  );
}

/** 按字段类型给出合适的值输入：数字填数，单选下拉，「在其中」点选多个。 */
function ValueInput({
  field,
  op,
  value,
  onChange,
}: {
  field: ConditionField;
  op: string;
  value: string;
  onChange: (v: string) => void;
}) {
  if (field.kind === '数字') {
    if (op === '有' || op === '没有')
      return (
        <input
          className="input sm"
          value={value}
          placeholder="空 = 任何年龄；或 0—15周岁"
          onChange={(e) => onChange(e.target.value)}
        />
      );
    return (
      <span className="pol-num">
        <input
          className="input sm"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
        />
        <small>{field.values}</small>
      </span>
    );
  }
  if (field.options.length === 0)
    return (
      <input className="input sm" value={value} placeholder={field.values} onChange={(e) => onChange(e.target.value)} />
    );
  if (op === '在其中') {
    const picked = value ? value.split('、') : [];
    const toggle = (o: string) =>
      onChange(field.options.filter((x) => (x === o ? !picked.includes(o) : picked.includes(x))).join('、'));
    return (
      <div className="chips pol-chips">
        {field.options.map((o) => (
          <button key={o} type="button" className={`chip${picked.includes(o) ? ' on' : ''}`} onClick={() => toggle(o)}>
            {o}
          </button>
        ))}
      </div>
    );
  }
  return (
    <select className="input sm" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{op === '有' || op === '没有' ? '任意一项' : '请选择'}</option>
      {field.options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  );
}

/** 材料、渠道这类「一项一行」的简单列表。 */
function Rows<T>({
  rows,
  blankRow,
  addLabel,
  empty,
  onChange,
  render,
}: {
  rows: T[];
  blankRow: T;
  addLabel: string;
  empty: string;
  onChange: (rows: T[]) => void;
  render: (row: T, put: (row: T) => void) => ReactNode;
}) {
  return (
    <div className="pol-rows">
      {rows.length === 0 && <p className="muted pol-empty">{empty}</p>}
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 材料、渠道行没有 id，增删都按位置，下标就是它的身份
        <div className="pol-row" key={i}>
          {render(row, (next) => onChange(rows.map((r, j) => (j === i ? next : r))))}
          <button
            className="icon-btn"
            title="删掉这项"
            aria-label="删掉这项"
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <button className="btn sm" onClick={() => onChange([...rows, blankRow])}>
        <Plus size={14} />
        {addLabel}
      </button>
    </div>
  );
}

function PublishDialog({
  detail,
  busy,
  onClose,
  onConfirm,
}: {
  detail: PolicyDetail;
  busy: boolean;
  onClose: () => void;
  onConfirm: (review: string) => void;
}) {
  const [review, setReview] = useState(detail.review);
  const checks = [
    { ok: Boolean(review.trim()), text: '填了核对情况' },
    { ok: detail.channels > 0, text: `有办理渠道（${detail.channels} 种）` },
    { ok: !detail.expired, text: detail.effective_to ? `没过失效日期 ${detail.effective_to}` : '长期有效' },
  ];
  return (
    <Modal
      title={`上架 ${detail.code} ${detail.name}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || checks.some((c) => !c.ok)}
            onClick={() => onConfirm(review)}
          >
            上架
          </button>
        </>
      }
    >
      <Field label="核对情况" required hint="居民政策请街道 / 社区核对；企业政策由 B 对照原文自查">
        <input
          className="input"
          value={review}
          maxLength={200}
          placeholder="如 汉阳街道 2026-11-20 已核对"
          onChange={(e) => setReview(e.target.value)}
          autoFocus
        />
      </Field>
      <ul className="pol-checks">
        {checks.map((c) => (
          <li key={c.text} className={c.ok ? 'ok' : 'no'}>
            {c.ok ? '✓' : '✕'} {c.text}
          </li>
        ))}
      </ul>
      <p className="muted small">上架后居民端、企业端显示这条政策；点列表页「写入知识库」后政策助手才能检索到。</p>
    </Modal>
  );
}

function ConfirmDialog({
  title,
  confirm,
  danger,
  onClose,
  onConfirm,
  children,
}: {
  title: string;
  confirm: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm}>
            {confirm}
          </button>
        </>
      }
    >
      <p>{children}</p>
    </Modal>
  );
}
