import { ImagePlus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  type Activity,
  type ActivityList,
  addActivity,
  cancelActivity,
  editActivity,
  getActivities,
  publishActivity,
  uploadPoster,
} from '../../api/activities';
import { ApiError } from '../../api/client';
import { Badge, Card, Empty, Field, Loading, Modal, PageHead, Presence, useLoad, useToast } from '../../components';
import { fmtTime, fromLocalInput, toLocalInput } from '../../format';
import { money } from '../../money';
import { useSession } from '../../session';
import './activities.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : '操作没有成功');

interface FormState {
  store_id: number;
  title: string;
  body: string;
  place: string;
  join_mode: string;
  fee: string;
  capacity: string;
  cancel_rule: string;
  starts_at: string;
  ends_at: string;
  signup_deadline: string;
  poster_id?: number;
  poster_thumb_id?: number;
  poster?: string;
  thumb?: string;
}

function emptyForm(storeId: number): FormState {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start);
  end.setHours(12, 0, 0, 0);
  return {
    store_id: storeId,
    title: '',
    body: '',
    place: '',
    join_mode: 'signup',
    fee: '0',
    capacity: '20',
    cancel_rule: '',
    starts_at: toLocalInput(start.toISOString()),
    ends_at: toLocalInput(end.toISOString()),
    signup_deadline: '',
  };
}

function formOf(a: Activity): FormState {
  return {
    store_id: a.store_id,
    title: a.title,
    body: a.body,
    place: a.place,
    join_mode: a.join_mode,
    fee: String(a.fee_fen / 100),
    capacity: String(a.capacity),
    cancel_rule: a.cancel_rule,
    starts_at: toLocalInput(a.starts_at),
    ends_at: toLocalInput(a.ends_at),
    signup_deadline: a.signup_deadline ? toLocalInput(a.signup_deadline) : '',
    poster_id: undefined,
    poster_thumb_id: undefined,
    poster: a.poster ?? undefined,
    thumb: a.thumb ?? undefined,
  };
}

/** 活动管理：店员可拟稿，店长发布 / 取消；活动按门店隔离。 */
export default function Activities() {
  const { me } = useSession();
  const toast = useToast();
  const owner = me.user.role === 'owner';
  const [data, reload, error] = useLoad<ActivityList>(getActivities, []);
  const [editing, setEditing] = useState<Activity | 'new' | null>(null);
  const [cancelling, setCancelling] = useState<Activity | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="活动管理" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  const items = data.items;
  const draft = items.filter((a) => a.status === 'draft');
  const published = items.filter((a) => a.status === 'published');
  const cancelled = items.filter((a) => a.status === 'cancelled');

  const publish = (a: Activity) => {
    setBusy(a.id);
    publishActivity(a.id).then(
      () => {
        setBusy(null);
        toast('活动已发布，到了开始时间就会生效');
        reload();
      },
      (e: unknown) => {
        setBusy(null);
        toast(errorText(e), 'err');
      },
    );
  };

  const cancel = () => {
    if (!cancelling || !reason.trim()) return;
    cancelActivity(cancelling.id, reason.trim()).then(
      () => {
        toast('活动已取消，历史记录保留原因');
        setCancelling(null);
        setReason('');
        reload();
      },
      (e: unknown) => toast(errorText(e), 'err'),
    );
  };

  return (
    <div className="page">
      <PageHead
        title="活动管理"
        sub="认证商家可以在授权范围内发布门店活动：店员拟稿、店长发布；发布后到开始时间生效，取消要写原因。"
        actions={
          <button
            className="btn primary"
            onClick={() => setEditing('new')}
            disabled={me.merchant.store_list.length === 0}
          >
            拟一个活动
          </button>
        }
      />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">草稿</span>
          <strong>
            {draft.length}
            <small>个</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">已发布</span>
          <strong>
            {published.length}
            <small>个</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">已取消</span>
          <strong>
            {cancelled.length}
            <small>个</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">当前账号</span>
          <strong className="activity-role">{me.user.role_name}</strong>
          <span className="stat-foot">{owner ? '可以发布和取消活动' : '可以拟稿，发布要店长来'}</span>
        </div>
      </div>

      {items.length === 0 ? (
        <Card>
          <Empty>
            还没有活动。{owner ? '点右上角「拟一个活动」，店员也可以先拟稿。' : '点右上角「拟一个活动」先拟稿。'}
          </Empty>
        </Card>
      ) : (
        <>
          {published.length > 0 && (
            <ActivityTable
              title="已发布"
              items={published}
              owner={owner}
              busy={busy}
              onEdit={setEditing}
              onPublish={publish}
              onCancel={(a) => {
                setCancelling(a);
                setReason('');
              }}
            />
          )}
          {draft.length > 0 && (
            <ActivityTable
              title="草稿"
              items={draft}
              owner={owner}
              busy={busy}
              onEdit={setEditing}
              onPublish={publish}
              onCancel={(a) => {
                setCancelling(a);
                setReason('');
              }}
            />
          )}
          {cancelled.length > 0 && (
            <ActivityTable
              title="已取消"
              items={cancelled}
              owner={owner}
              busy={busy}
              onEdit={setEditing}
              onPublish={publish}
              onCancel={(a) => {
                setCancelling(a);
                setReason('');
              }}
            />
          )}
        </>
      )}

      <Presence>
        {editing && (
          <ActivityForm
            activity={editing === 'new' ? null : editing}
            data={data}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
        {cancelling && (
          <Modal
            title={`取消「${cancelling.title}」`}
            onClose={() => setCancelling(null)}
            footer={
              <>
                <button className="btn" onClick={() => setCancelling(null)}>
                  再想想
                </button>
                <button className="btn danger" disabled={!reason.trim() || busy === cancelling.id} onClick={cancel}>
                  确认取消
                </button>
              </>
            }
          >
            <Field label="取消原因" required hint="保留在历史记录里，不超过 200 字">
              <input
                className="input"
                maxLength={200}
                placeholder="如：场地临时检修"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <p className="muted small">取消后不能恢复，也不能再发布。</p>
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function ActivityTable({
  title,
  items,
  owner,
  busy,
  onEdit,
  onPublish,
  onCancel,
}: {
  title: string;
  items: Activity[];
  owner: boolean;
  busy: number | null;
  onEdit: (a: Activity) => void;
  onPublish: (a: Activity) => void;
  onCancel: (a: Activity) => void;
}) {
  return (
    <Card title={`${title}（${items.length}）`} pad={false} className="activity-card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>活动</th>
              <th>门店</th>
              <th>时间</th>
              <th>参与方式</th>
              <th className="r">名额</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => (
              <tr key={a.id}>
                <td>
                  <div className="activity-title">
                    {a.thumb ? (
                      <img src={a.thumb} alt="" />
                    ) : (
                      <span className="activity-noimg">
                        <ImagePlus size={16} />
                      </span>
                    )}
                    <div>
                      <b>{a.title}</b>
                      <div className="sub">
                        {a.place} {a.fee_fen > 0 && `· 费用 ${money(a.fee_fen)}`}
                      </div>
                    </div>
                  </div>
                </td>
                <td>{a.store}</td>
                <td>
                  {fmtTime(a.starts_at)}
                  <div className="sub">到 {fmtTime(a.ends_at)}</div>
                </td>
                <td>{a.join_mode_name}</td>
                <td className="r">
                  {a.joined} / {a.capacity}
                </td>
                <td>
                  <Badge tone={phaseTone(a.phase)} dot>
                    {a.phase_name}
                  </Badge>
                  {a.status === 'cancelled' && a.cancel_reason && <div className="sub">原因：{a.cancel_reason}</div>}
                  {a.status === 'published' && (
                    <div className="sub">发布 {a.published_at ? fmtTime(a.published_at) : '—'}</div>
                  )}
                </td>
                <td className="activity-actions">
                  {a.status === 'draft' && (
                    <>
                      <button className="btn sm" onClick={() => onEdit(a)}>
                        编辑
                      </button>
                      {owner && (
                        <button
                          className="btn sm primary"
                          disabled={busy === a.id || !a.poster}
                          title={a.poster ? '' : '先上传海报才能发布'}
                          onClick={() => onPublish(a)}
                        >
                          发布
                        </button>
                      )}
                      {owner && (
                        <button className="btn sm" onClick={() => onCancel(a)}>
                          取消
                        </button>
                      )}
                    </>
                  )}
                  {a.status === 'published' && (
                    <>
                      {owner && a.phase !== 'ended' && (
                        <button className="btn sm" onClick={() => onEdit(a)}>
                          编辑
                        </button>
                      )}
                      {owner && (
                        <button className="btn sm" onClick={() => onCancel(a)}>
                          取消
                        </button>
                      )}
                      {!owner && <span className="muted small">只有店长能改</span>}
                    </>
                  )}
                  {a.status === 'cancelled' && <span className="muted small">已结束</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function phaseTone(phase: string): 'gray' | 'orange' | 'blue' | 'green' | 'red' {
  if (phase === 'live') return 'green';
  if (phase === 'scheduled') return 'blue';
  if (phase === 'draft') return 'orange';
  if (phase === 'cancelled') return 'red';
  return 'gray';
}

function ActivityForm({
  activity,
  data,
  onClose,
  onSaved,
}: {
  activity: Activity | null;
  data: ActivityList;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { me } = useSession();
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() =>
    activity ? formOf(activity) : emptyForm(me.merchant.store_list[0]?.id ?? 0),
  );
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const owner = me.user.role === 'owner';
  const set = (k: keyof FormState) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const upload = async (file: File) => {
    setUploading(true);
    setProblem('');
    try {
      const p = await uploadPoster(file);
      setForm((f) => ({ ...f, poster_id: p.poster_id, poster_thumb_id: p.thumb_id, poster: p.poster, thumb: p.thumb }));
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setUploading(false);
    }
  };

  const save = () => {
    const title = form.title.trim();
    const place = form.place.trim();
    const capacity = Number(form.capacity);
    const feeFen = Math.round(Number(form.fee || '0') * 100);
    const startsAt = fromLocalInput(form.starts_at);
    const endsAt = fromLocalInput(form.ends_at);
    if (!title) return setProblem('活动主题要填');
    if (!place) return setProblem('活动地址要填');
    if (!startsAt || !endsAt) return setProblem('开始和结束时间都要填');
    if (endsAt <= startsAt) return setProblem('结束时间要晚于开始时间');
    if (!Number.isInteger(capacity) || capacity < data.limits.capacity_min || capacity > data.limits.capacity_max) {
      return setProblem(`名额填 ${data.limits.capacity_min}～${data.limits.capacity_max} 个`);
    }
    if (!Number.isFinite(feeFen) || feeFen < 0 || feeFen > data.limits.fee_max_fen) {
      return setProblem('费用填 0 或不大于 10000 元');
    }
    const payload = {
      store_id: form.store_id,
      title,
      body: form.body,
      place,
      join_mode: form.join_mode,
      fee_fen: feeFen,
      capacity,
      cancel_rule: form.cancel_rule,
      starts_at: startsAt,
      ends_at: endsAt,
      signup_deadline: fromLocalInput(form.signup_deadline),
      ...(form.poster_id && form.poster_thumb_id
        ? { poster_id: form.poster_id, poster_thumb_id: form.poster_thumb_id }
        : {}),
    };
    setBusy(true);
    setProblem('');
    const request = activity ? editActivity(activity.id, payload) : addActivity(payload);
    request.then(
      () => {
        setBusy(false);
        toast(activity ? '活动已保存' : '活动草稿已保存');
        onSaved();
      },
      (e: unknown) => {
        setBusy(false);
        setProblem(errorText(e));
      },
    );
  };

  return (
    <Modal
      title={activity ? '编辑活动' : '拟一个活动'}
      width={640}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy || uploading} onClick={save}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      {problem && <div className="form-error">{problem}</div>}
      <div className="form-grid">
        <Field label="活动主题" required hint={`${data.limits.title} 字以内`}>
          <input className="input" maxLength={data.limits.title} value={form.title} onChange={set('title')} />
        </Field>
        <Field label="参与方式" required hint="每场只选一个主操作">
          <select className="input" value={form.join_mode} onChange={set('join_mode')}>
            {data.join_modes.map((m) => (
              <option key={m.key} value={m.key}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        {me.merchant.store_list.length > 1 && (
          <Field label="门店" required>
            <select
              className="input"
              value={form.store_id}
              onChange={(e) => setForm((f) => ({ ...f, store_id: Number(e.target.value) }))}
            >
              {me.merchant.store_list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="活动地址" required hint={`${data.limits.place} 字以内`}>
          <input className="input" maxLength={data.limits.place} value={form.place} onChange={set('place')} />
        </Field>
        <Field label="名额" required hint={`${data.limits.capacity_min}～${data.limits.capacity_max} 个`}>
          <input
            className="input"
            inputMode="numeric"
            value={form.capacity}
            onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value.replace(/\D/g, '') }))}
          />
        </Field>
        <Field label="费用（元）" hint="免费填 0">
          <input
            className="input"
            inputMode="decimal"
            value={form.fee}
            onChange={(e) => setForm((f) => ({ ...f, fee: e.target.value.replace(/[^\d.]/g, '') }))}
          />
        </Field>
      </div>
      <Field label="活动说明" hint={`${data.limits.body} 字以内`}>
        <textarea
          className="input activity-body"
          maxLength={data.limits.body}
          value={form.body}
          onChange={set('body')}
        />
      </Field>
      <div className="form-grid">
        <Field label="开始时间" required>
          <input className="input" type="datetime-local" value={form.starts_at} onChange={set('starts_at')} />
        </Field>
        <Field label="结束时间" required>
          <input className="input" type="datetime-local" value={form.ends_at} onChange={set('ends_at')} />
        </Field>
        <Field label="报名截止" hint="不填就没有截止时间">
          <input
            className="input"
            type="datetime-local"
            value={form.signup_deadline}
            onChange={set('signup_deadline')}
          />
        </Field>
      </div>
      <Field label="取消规则" hint={`${data.limits.cancel_rule} 字以内`}>
        <input
          className="input"
          maxLength={data.limits.cancel_rule}
          placeholder="如：开始前 2 小时可取消"
          value={form.cancel_rule}
          onChange={set('cancel_rule')}
        />
      </Field>
      <div className="activity-poster">
        <span className="field-label">活动海报</span>
        {form.poster ? (
          <div className="activity-poster-preview">
            <img src={form.poster} alt="活动海报" />
            <button type="button" className="btn sm" onClick={() => fileInput.current?.click()} disabled={uploading}>
              <Upload size={14} /> {uploading ? '上传中…' : '换一张'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="activity-poster-add"
            onClick={() => fileInput.current?.click()}
            disabled={uploading}
          >
            <ImagePlus size={22} />
            <span>{uploading ? '上传中…' : '上传真实海报'}</span>
            <small>发布前必须有海报</small>
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = '';
          }}
        />
      </div>
      <p className="muted small">
        {activity
          ? owner
            ? '已发布的活动修改后立即生效；时间、地点变更请确认已通知参与人。'
            : '店员只能改草稿，发布和改已发布的活动要店长来做。'
          : '保存后是草稿，店员也能拟稿；店长点「发布」后才生效。'}
      </p>
    </Modal>
  );
}
