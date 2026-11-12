import { KeyRound, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { passwordProblem, type Role, usePasswordRule } from '../../api/auth';
import { api } from '../../api/client';
import {
  Badge,
  Field,
  isMobile,
  Loading,
  Modal,
  needText,
  PageHead,
  Presence,
  type Tone,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './staff.css';

interface StaffRow {
  id: number;
  username: string;
  name: string;
  role: Role;
  phone: string;
  active: boolean;
  must_change_password: boolean;
  locked: boolean;
  created_at: string;
}
const ROLE_TONE: Record<Role, Tone> = {
  admin: 'purple',
  manager: 'teal',
  supervisor: 'blue',
  duty: 'red',
  cs: 'orange',
  grid: 'pink',
  station: 'orange',
  printer: 'green',
  clinic: 'teal',
  finance: 'blue',
};

export default function StaffPage() {
  const { meta, me } = useSession();
  const [list, reload] = useLoad(() => api<StaffRow[]>('/api/staff'));
  const [editing, setEditing] = useState<StaffRow | 'new' | null>(null);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const done = () => {
    setEditing(null);
    setResetting(null);
    reload();
  };
  return (
    <div className="page">
      <PageHead
        title="账号管理"
        sub="按角色决定能看到哪些菜单：管家、主管、值班员、客服、网格员各看各的"
        actions={
          <button className="btn primary" onClick={() => setEditing('new')}>
            <Plus size={16} />
            新建账号
          </button>
        }
      />
      <div className="card">
        {!list ? (
          <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>姓名</th>
                <th>账号</th>
                <th>角色</th>
                <th>手机号</th>
                <th>状态</th>
                <th>创建时间</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.active ? '' : 'row-off'}>
                  <td>
                    <strong>{s.name}</strong>
                  </td>
                  <td className="mono">{s.username}</td>
                  <td>
                    <Badge tone={ROLE_TONE[s.role]}>{meta.roles[s.role]}</Badge>
                  </td>
                  <td>{s.phone || '—'}</td>
                  <td>
                    <div className="tags">
                      {s.active ? (
                        <Badge tone="green" dot>
                          正常
                        </Badge>
                      ) : (
                        <Badge dot>停用</Badge>
                      )}
                      {s.locked && <Badge tone="red">已锁定</Badge>}
                      {s.must_change_password && <Badge tone="orange">待改密</Badge>}
                    </div>
                  </td>
                  <td className="nowrap">{fmtTime(s.created_at, true)}</td>
                  <td className="r nowrap">
                    {s.id !== me.id && (
                      <button
                        className="icon-btn"
                        title="重置密码"
                        aria-label={`重置 ${s.name} 的密码`}
                        onClick={() => setResetting(s)}
                      >
                        <KeyRound size={15} />
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      title="编辑"
                      aria-label={`编辑 ${s.name}`}
                      onClick={() => setEditing(s)}
                    >
                      <Pencil size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Presence>
        {editing && (
          <StaffDialog row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={done} />
        )}
      </Presence>
      <Presence>
        {resetting && <ResetDialog row={resetting} onClose={() => setResetting(null)} onSaved={done} />}
      </Presence>
    </div>
  );
}

function StaffDialog({ row, onClose, onSaved }: { row: StaffRow | null; onClose: () => void; onSaved: () => void }) {
  const { meta, me } = useSession();
  const toast = useToast();
  const rule = usePasswordRule();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    username: row?.username ?? '',
    name: row?.name ?? '',
    role: row?.role ?? 'manager',
    phone: row?.phone ?? '',
    password: '',
    active: row?.active ?? true,
  });
  const self = row?.id === me.id;
  const v = useValidation({
    name: needText(f.name, '姓名'),
    username:
      !row &&
      (!f.username
        ? '请填写账号'
        : !/^[a-zA-Z0-9_.-]{3,40}$/.test(f.username) && '账号 3～40 位，只能用字母、数字和 _ . -'),
    phone: f.phone && !isMobile(f.phone) && '手机号要 11 位，1 开头',
    password: !row && passwordProblem(f.password, rule, '初始密码'),
  });
  const submit = async () => {
    if (!v.check()) return;
    setBusy(true);
    try {
      const json = row
        ? { name: f.name.trim(), role: f.role, phone: f.phone, active: f.active }
        : { ...f, name: f.name.trim() };
      await api(row ? `/api/staff/${row.id}` : '/api/staff', { method: row ? 'PUT' : 'POST', json });
      toast(row ? '已保存' : '账号已建好，把账号和初始密码告诉本人，首次登录时会要求改密码');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={row ? `编辑 ${row.name}` : '新建账号'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy} onClick={submit}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="姓名" required error={v.err('name')}>
          <input
            className="input"
            value={f.name}
            maxLength={40}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field
          label="账号"
          required={!row}
          error={v.err('username')}
          hint={row ? '账号建好后不能改' : '登录用，字母、数字或 _ . -'}
        >
          <input
            className="input mono"
            value={f.username}
            disabled={Boolean(row)}
            maxLength={40}
            onChange={(e) => setF({ ...f, username: e.target.value.trim() })}
          />
        </Field>
        <Field label="角色" required hint={self ? '不能取消自己的管理员角色' : undefined}>
          <select
            className="input"
            value={f.role}
            disabled={self}
            onChange={(e) => setF({ ...f, role: e.target.value as Role })}
          >
            {Object.entries(meta.roles).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="手机号" error={v.err('phone')} hint="选填">
          <input
            className="input"
            inputMode="numeric"
            maxLength={11}
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '') })}
          />
        </Field>
        {!row && (
          <Field
            label="初始密码"
            required
            error={v.err('password')}
            hint={rule && `${rule.text}；本人首次登录时要改掉`}
          >
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={f.password}
              onChange={(e) => setF({ ...f, password: e.target.value })}
            />
          </Field>
        )}
        <Field label="状态" hint={self ? '不能停用自己' : !f.active ? '停用后立即退出登录，不能再登录' : undefined}>
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.active}
              disabled={self}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />
            {f.active ? '正常' : '停用'}
          </label>
        </Field>
      </div>
    </Modal>
  );
}

/** 管理员重置员工密码（B2-05）：员工用新密码登录后要先改成自己的密码；锁定的账号一并解锁 */
function ResetDialog({ row, onClose, onSaved }: { row: StaffRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const rule = usePasswordRule();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const v = useValidation({ password: passwordProblem(password, rule, '新密码') });
  const submit = async () => {
    if (!v.check()) return;
    setBusy(true);
    try {
      await api(`/api/staff/${row.id}/password`, { method: 'POST', json: { password } });
      toast(`已重置 ${row.name} 的密码，请把新密码告诉本人`);
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`重置 ${row.name} 的密码`}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy} onClick={submit}>
            {busy ? '重置中…' : '重置密码'}
          </button>
        </>
      }
    >
      <p className="staff-reset-note">
        重置后原密码立即不能再登录。{row.name}用新密码登录时要先改成自己的密码
        {row.locked ? '；账号的锁定会一并解除' : ''}。
      </p>
      <Field label="新密码" required error={v.err('password')} hint={rule?.text}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
        />
      </Field>
    </Modal>
  );
}
