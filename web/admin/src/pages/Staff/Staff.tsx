import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import type { Role } from '../../api/auth';
import { api } from '../../api/client';
import { Badge, Field, Loading, Modal, PageHead, Presence, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';

interface StaffRow {
  id: number;
  username: string;
  name: string;
  role: Role;
  phone: string;
  active: boolean;
  created_at: string;
}
const ROLE_TONE: Record<Role, 'purple' | 'teal' | 'blue' | 'red' | 'orange'> = {
  admin: 'purple',
  manager: 'teal',
  supervisor: 'blue',
  duty: 'red',
  cs: 'orange',
};

export default function StaffPage() {
  const { meta } = useSession();
  const [list, reload] = useLoad(() => api<StaffRow[]>('/api/staff'));
  const [editing, setEditing] = useState<StaffRow | 'new' | null>(null);
  return (
    <div className="page">
      <PageHead
        title="账号管理"
        sub="按角色决定能看到哪些菜单：管家、主管、值班员、客服各看各的"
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
                    {s.active ? (
                      <Badge tone="green" dot>
                        正常
                      </Badge>
                    ) : (
                      <Badge dot>停用</Badge>
                    )}
                  </td>
                  <td className="nowrap">{fmtTime(s.created_at, true)}</td>
                  <td className="r">
                    <button className="icon-btn" onClick={() => setEditing(s)}>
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
          <StaffDialog
            row={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function StaffDialog({ row, onClose, onSaved }: { row: StaffRow | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const toast = useToast();
  const [f, setF] = useState({
    username: row?.username ?? '',
    name: row?.name ?? '',
    role: row?.role ?? 'manager',
    phone: row?.phone ?? '',
    password: '',
    active: row?.active ?? true,
  });
  const submit = async () => {
    try {
      await api(row ? `/api/staff/${row.id}` : '/api/staff', { method: row ? 'PUT' : 'POST', json: f });
      toast('已保存');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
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
          <button className="btn primary" onClick={submit}>
            保存
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="姓名">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="账号">
          <input
            className="input mono"
            value={f.username}
            disabled={Boolean(row)}
            onChange={(e) => setF({ ...f, username: e.target.value })}
          />
        </Field>
        <Field label="角色">
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {Object.entries(meta.roles).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="手机号">
          <input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label={row ? '重置密码' : '初始密码'} hint={row ? '留空则不修改' : '至少 8 位'}>
          <input
            className="input"
            type="password"
            value={f.password}
            onChange={(e) => setF({ ...f, password: e.target.value })}
          />
        </Field>
        <Field label="状态">
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.active}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />
            {f.active ? '正常' : '停用'}
          </label>
        </Field>
      </div>
    </Modal>
  );
}
