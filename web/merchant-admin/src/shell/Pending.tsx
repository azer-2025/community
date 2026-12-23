import { CircleAlert, Clock, FileImage, LogOut, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../api/client';
import type { Application, Me } from '../api/merchant';
import { Badge } from '../components';
import { useSession } from '../session';
import { ApplicationForm, applicationReady } from './ApplicationForm';
import './login.css';

/**
 * 商户还没通过审核时的页面（docs/rules/merchant.md「商户状态」）：看审核进度、上传营业执照、改资料。
 * 被驳回的照驳回原因改好，点「重新提交」回到待审核。店员只能看进度。
 */
export default function Pending() {
  const { me, setMe, logout } = useSession();
  const m = me.merchant;
  const owner = me.user.role === 'owner';
  const store = m.store_list[0];
  const [form, setForm] = useState<Application>({
    name: m.name,
    credit_code: m.credit_code,
    contact_name: m.contact_name,
    category: m.category,
    store_name: store?.name ?? '',
    store_address: store?.address ?? '',
    store_hours: store?.hours ?? '',
  });
  const [editing, setEditing] = useState(m.status === 'rejected');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const rejected = m.status === 'rejected';

  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const next = await api<Me>('/api/merchant/application', { method: 'PUT', json: form });
      setMe(next);
      setEditing(false);
      setMessage(rejected ? '已重新提交，等待物业审核' : '资料已保存');
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login apply">
      <div className="login-card wide">
        <div className={`review-state ${m.status}`}>
          {rejected ? <CircleAlert size={26} /> : <Clock size={26} />}
          <div>
            <strong>{rejected ? '入驻申请没通过' : '入驻申请审核中'}</strong>
            <span>
              {rejected
                ? `物业的意见：${m.reject_reason}`
                : m.license_url
                  ? '物业审核通过后就能用了。审核期间可以换营业执照、改资料；审核结果会自动提示，不用手动刷新。'
                  : '先在下面上传营业执照照片，物业要看过执照才能通过。审核结果会自动提示，不用手动刷新。'}
            </span>
          </div>
        </div>

        <div className="summary">
          <div>
            <span>商户</span>
            <b>{m.name}</b>
          </div>
          <div>
            <span>状态</span>
            <Badge tone={rejected ? 'red' : 'orange'} dot>
              {m.status_name}
            </Badge>
          </div>
          <div>
            <span>店长</span>
            <b>
              {m.contact_name} {m.contact_phone}
            </b>
          </div>
        </div>

        {owner && <License />}

        {owner &&
          (editing ? (
            <>
              <ApplicationForm value={form} onChange={setForm} />
              {message && <div className="form-error">{message}</div>}
              <div className="row-btns">
                {!rejected && (
                  <button className="btn" onClick={() => setEditing(false)} disabled={busy}>
                    取消
                  </button>
                )}
                <button className="btn primary" onClick={save} disabled={busy || !applicationReady(form)}>
                  {busy ? '提交中…' : rejected ? '改好了，重新提交' : '保存'}
                </button>
              </div>
            </>
          ) : (
            <>
              {message && <div className="form-error">{message}</div>}
              <button className="btn block" onClick={() => setEditing(true)}>
                改资料
              </button>
            </>
          ))}

        <button className="btn login-back logout" onClick={logout}>
          <LogOut size={15} />
          退出登录
        </button>
      </div>
    </div>
  );
}

/** 营业执照照片：选一张图片 → 直传对象存储 → 提交（物业审核时要看）。 */
function License() {
  const { me, setMe } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = me.merchant.license_url;

  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const form = await api<{ id: number; url: string; fields: Record<string, string> }>(
        '/api/merchant/license/uploads',
        { method: 'POST', json: { filename: file.name, content_type: file.type, size: file.size } },
      );
      const body = new FormData();
      for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
      body.append('file', file);
      const res = await fetch(form.url, { method: 'POST', body }).catch(() => null);
      if (!res?.ok) throw new Error('照片没传上去，请再试一次');
      setMe(await api<Me>('/api/merchant/license', { method: 'POST', json: { file_id: form.id } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="license">
      <h3 className="form-sec">营业执照</h3>
      {url ? (
        <img src={url} alt="营业执照" />
      ) : (
        <p className="license-none">
          <FileImage size={18} />
          还没上传营业执照照片，物业审核时要看
        </p>
      )}
      <button className="btn block" onClick={() => input.current?.click()} disabled={busy}>
        <Upload size={15} />
        {busy ? '正在上传…' : url ? '换一张' : '上传营业执照照片'}
      </button>
      {error && <div className="form-error">{error}</div>}
      <input
        ref={input}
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
  );
}
