import { Calendar, MapPin, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Notice } from '../../api/notices';
import {
  Badge,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  needText,
  PageHead,
  Presence,
  Segmented,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import { fmtTime, fromLocalInput, toLocalInput } from '../../format';
import './notices.css';

export default function Notices() {
  const toast = useToast();
  const [kind, setKind] = useState<'notice' | 'activity'>('activity');
  const [list, reload] = useLoad(() => api<Notice[]>(`/api/notices?kind=${kind}`), [kind], true);
  const [editing, setEditing] = useState<Notice | 'new' | null>(null);
  const [signups, setSignups] = useState<number | null>(null);

  const [removing, setRemoving] = useState<Notice | null>(null);
  const remove = async (n: Notice) => {
    setRemoving(null);
    try {
      await api(`/api/notices/${n.id}`, { method: 'DELETE' });
      reload();
      toast('已删除');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="page">
      <PageHead
        title="通知与活动"
        sub="发布后居民可在对话里问到（“这周有什么活动”），活动可直接报名"
        actions={
          <button className="btn primary" onClick={() => setEditing('new')}>
            <Plus size={16} />
            新建{kind === 'activity' ? '活动' : '通知'}
          </button>
        }
      />
      <div className="toolbar">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'activity', label: '社区活动' },
            { value: 'notice', label: '社区通知' },
          ]}
        />
      </div>
      {!list ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <Empty>还没有内容</Empty>
        </Card>
      ) : (
        <div className="notice-grid">
          {list.map((n) => (
            <article key={n.id} className="notice-card">
              <div className="notice-top">
                {n.published ? (
                  <Badge tone="green" dot>
                    已发布
                  </Badge>
                ) : (
                  <Badge dot>草稿</Badge>
                )}
                <span className="grow" />
                <button className="icon-btn" title="编辑" onClick={() => setEditing(n)}>
                  <Pencil size={15} />
                </button>
                <button className="icon-btn" title="删除" onClick={() => setRemoving(n)}>
                  <Trash2 size={15} />
                </button>
              </div>
              <h3>{n.title}</h3>
              {n.body && <p>{n.body}</p>}
              {n.kind === 'activity' ? (
                <div className="notice-meta">
                  <span>
                    <Calendar size={13} /> {fmtTime(n.start_at)}
                    {n.end_at && ` – ${fmtTime(n.end_at).slice(6)}`}
                  </span>
                  {n.place && (
                    <span>
                      <MapPin size={13} /> {n.place}
                    </span>
                  )}
                  <button className="link" onClick={() => setSignups(n.id)}>
                    <Users size={13} /> 报名 {n.signup_count}
                    {n.capacity ? ` / ${n.capacity}` : ''}
                  </button>
                  {n.capacity > 0 && (
                    <span className="meter">
                      <i style={{ width: `${Math.min(100, (n.signup_count / n.capacity) * 100)}%` }} />
                    </span>
                  )}
                </div>
              ) : (
                <div className="notice-meta">
                  <span>创建于 {fmtTime(n.created_at)}</span>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <Presence>
        {editing && (
          <NoticeDialog
            kind={kind}
            notice={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {removing && (
          <Modal
            title="删除确认"
            onClose={() => setRemoving(null)}
            width={420}
            footer={
              <>
                <button className="btn" onClick={() => setRemoving(null)}>
                  取消
                </button>
                <button className="btn danger" onClick={() => remove(removing)}>
                  删除
                </button>
              </>
            }
          >
            <p>删除「{removing.title}」后无法恢复。已有居民报名的活动不能删除，可改为不发布。</p>
          </Modal>
        )}
      </Presence>
      <Presence>{signups && <SignupDialog id={signups} onClose={() => setSignups(null)} />}</Presence>
    </div>
  );
}

function NoticeDialog({
  kind,
  notice,
  onClose,
  onSaved,
}: {
  kind: 'notice' | 'activity';
  notice: Notice | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const k = notice?.kind ?? kind;
  const [f, setF] = useState({
    title: notice?.title ?? '',
    body: notice?.body ?? '',
    place: notice?.place ?? '',
    start: toLocalInput(notice?.start_at ?? null),
    end: toLocalInput(notice?.end_at ?? null),
    capacity: notice?.capacity ?? 0,
    published: notice?.published ?? false,
    photos: notice?.photos ?? [],
  });
  const [oneLiner, setOneLiner] = useState('');
  const [drafting, setDrafting] = useState(false);
  const activity = k === 'activity';

  /** 一句话填表（D-259）：只填不存，物业确认后再保存 */
  const fillFromText = async () => {
    if (!oneLiner.trim()) return;
    setDrafting(true);
    try {
      const r = await api<{ fields: Record<string, string | number>; note: string }>('/api/community/draft-admin', {
        method: 'POST',
        json: { kind: k, text: oneLiner.trim() },
      });
      const f2 = r.fields;
      setF((prev) => ({
        ...prev,
        title: String(f2.title ?? prev.title),
        body: String(f2.body ?? prev.body),
        place: String(f2.place ?? prev.place),
        start: f2.start ? String(f2.start).slice(0, 16) : prev.start,
        capacity: Number(f2.capacity ?? prev.capacity),
      }));
      toast(r.note);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setDrafting(false);
    }
  };
  const v = useValidation({
    title: needText(f.title, '标题', 2),
    start: activity && !f.start && '请选择活动开始时间',
    end: activity && f.start && f.end && f.end <= f.start && '结束时间要晚于开始时间',
    capacity: (f.capacity < 0 || !Number.isInteger(f.capacity)) && '名额要填 0 或正整数',
  });
  const [uploading, setUploading] = useState(false);
  const uploadCover = async (file: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const token = localStorage.getItem('hys-staff-token') ?? '';
      const res = await fetch('/api/notices/uploads', {
        method: 'POST',
        body: form,
        headers: { Authorization: 'Bearer ' + token },
      });
      if (!res.ok) throw new Error('上传失败');
      const data = (await res.json()) as { url: string };
      setF((prev) => ({ ...prev, photos: [data.url] }));
      toast('封面已上传');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setUploading(false);
    }
  };
  const submit = async () => {
    if (!v.check()) return;
    const json = {
      kind: k,
      title: f.title,
      body: f.body,
      place: f.place,
      start_at: fromLocalInput(f.start),
      end_at: fromLocalInput(f.end),
      capacity: f.capacity,
      published: f.published,
      photos: f.photos,
    };
    try {
      await api(notice ? `/api/notices/${notice.id}` : '/api/notices', { method: notice ? 'PUT' : 'POST', json });
      toast(f.published ? '已发布' : '已保存为草稿');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`${notice ? '编辑' : '新建'}${k === 'activity' ? '活动' : '通知'}`}
      onClose={onClose}
      width={580}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={submit}>
            保存
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="一句话填表" wide hint="说一句，比如「周六下午3点在活动室办亲子手工，30 个名额」">
          <div className="row">
            <input
              className="input"
              value={oneLiner}
              onChange={(e) => setOneLiner(e.target.value)}
              placeholder="一句话描述，帮你把下面填好"
            />
            <button className="btn" type="button" disabled={drafting || !oneLiner.trim()} onClick={fillFromText}>
              {drafting ? '正在理解…' : '帮我填'}
            </button>
          </div>
        </Field>
        <Field label="封面" wide hint="活动卡片上显示的图（可不传）">
          <div className="row">
            <input
              type="file"
              accept="image/*"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadCover(file);
              }}
            />
            {f.photos.length > 0 && (
              <img
                src={f.photos[0]}
                alt="封面"
                style={{ width: 96, height: 64, objectFit: 'cover', borderRadius: 8 }}
              />
            )}
          </div>
        </Field>
        <Field label="标题" wide required error={v.err('title')}>
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
        </Field>
        <Field label="内容" wide hint="智能体回答居民提问时会引用这段内容">
          <textarea className="input" rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
        {activity && (
          <>
            <Field label="开始时间" required error={v.err('start')}>
              <input
                className="input"
                type="datetime-local"
                value={f.start}
                onChange={(e) => setF({ ...f, start: e.target.value })}
              />
            </Field>
            <Field label="结束时间" error={v.err('end')} hint="选填">
              <input
                className="input"
                type="datetime-local"
                value={f.end}
                onChange={(e) => setF({ ...f, end: e.target.value })}
              />
            </Field>
            <Field label="地点" hint="选填">
              <input className="input" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
            </Field>
            <Field label="名额" hint="0 表示不限" error={v.err('capacity')}>
              <input
                className="input"
                type="number"
                min={0}
                value={f.capacity}
                onChange={(e) => setF({ ...f, capacity: +e.target.value })}
              />
            </Field>
          </>
        )}
        <Field label="发布状态" wide>
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.published}
              onChange={(e) => setF({ ...f, published: e.target.checked })}
            />
            {f.published ? '发布后居民可见' : '草稿，居民不可见'}
          </label>
        </Field>
      </div>
    </Modal>
  );
}

function SignupDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const [n] = useLoad(() => api<Notice>(`/api/notices/${id}`), [id], true);
  return (
    <Modal title={n ? `报名名单 · ${n.title}` : '报名名单'} onClose={onClose} width={560}>
      {!n ? (
        <Loading />
      ) : n.signups!.length === 0 ? (
        <Empty>还没有人报名</Empty>
      ) : (
        <table className="table compact">
          <thead>
            <tr>
              <th>姓名</th>
              <th>房屋</th>
              <th>手机号</th>
              <th>报名时间</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {n.signups!.map((s, i) => (
              <tr key={i}>
                <td>{s.name}</td>
                <td>{s.house}</td>
                <td className="mono">{s.phone}</td>
                <td className="nowrap">{fmtTime(s.at)}</td>
                <td>{s.waitlisted ? '候补' : s.checked_in ? '已签到' : '已报名'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
