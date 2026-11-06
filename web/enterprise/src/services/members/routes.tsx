import { FolderTree, Pencil, Plus, Trash2, UserCheck, UserX } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Department, Member, Role } from '../../api/enterprise';
import {
  Badge,
  Empty,
  Field,
  isMobile,
  Loading,
  Modal,
  needText,
  PageHead,
  Presence,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './members.css';

const ROLE_NAMES: Record<Role, string> = { admin: '管理员', member: '成员' };
/** 部门筛选：全部、某个部门、没分部门 */
type Filter = 'all' | 'none' | number;

/** 成员与部门（A2-40）：管理员添加成员、改部门和角色、停用；管理部门。 */
export default function MembersPage() {
  const { me } = useSession();
  const [members, reloadMembers, membersError] = useLoad(() => api<Member[]>('/api/enterprise/members'));
  const [depts, reloadDepts] = useLoad(() => api<Department[]>('/api/enterprise/departments'));
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  const [toggling, setToggling] = useState<Member | null>(null);
  const [managing, setManaging] = useState(false);
  const reload = () => {
    reloadMembers();
    reloadDepts();
  };

  const shown = (members ?? []).filter((m) =>
    filter === 'all' ? true : filter === 'none' ? m.department_id === null : m.department_id === filter,
  );
  const unassigned = (members ?? []).filter((m) => m.active && m.department_id === null).length;
  const active = (members ?? []).filter((m) => m.active).length;

  return (
    <div className="page">
      <PageHead
        title="成员与部门"
        sub="管理员能管理成员、知识库，能用政策申报；成员能用知识库问答和办公助手。添加后对方用手机号收验证码登录。"
        actions={
          <>
            <button className="btn" onClick={() => setManaging(true)}>
              <FolderTree size={16} />
              管理部门
            </button>
            <button className="btn primary" onClick={() => setEditing('new')}>
              <Plus size={16} />
              添加成员
            </button>
          </>
        }
      />
      <div className="mb-filter chips">
        <button className={`chip${filter === 'all' ? ' on' : ''}`} onClick={() => setFilter('all')}>
          全部 <span>{active}</span>
        </button>
        {(depts ?? []).map((d) => (
          <button key={d.id} className={`chip${filter === d.id ? ' on' : ''}`} onClick={() => setFilter(d.id)}>
            {d.name} <span>{d.members}</span>
          </button>
        ))}
        {unassigned > 0 && (
          <button className={`chip${filter === 'none' ? ' on' : ''}`} onClick={() => setFilter('none')}>
            未分部门 <span>{unassigned}</span>
          </button>
        )}
      </div>
      <div className="card">
        {membersError ? (
          <Empty>{membersError}</Empty>
        ) : !members ? (
          <Loading />
        ) : !shown.length ? (
          <Empty>这个部门还没有成员</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>姓名</th>
                <th>手机号</th>
                <th>部门</th>
                <th>角色</th>
                <th>状态</th>
                <th>添加时间</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => {
                const self = m.id === me.member.id;
                return (
                  <tr key={m.id} className={m.active ? '' : 'row-off'}>
                    <td>
                      <strong>{m.name}</strong>
                      {self && <span className="mb-me">我</span>}
                    </td>
                    <td className="mono-soft">{m.phone}</td>
                    <td>{m.department || <span className="muted">未分部门</span>}</td>
                    <td>
                      <Badge tone={m.role === 'admin' ? 'brand' : 'gray'}>{m.role_name}</Badge>
                    </td>
                    <td>
                      {m.active ? (
                        <Badge tone="green" dot>
                          正常
                        </Badge>
                      ) : (
                        <Badge dot>已停用</Badge>
                      )}
                    </td>
                    <td className="nowrap muted">{fmtTime(m.created_at, true)}</td>
                    <td className="r nowrap">
                      <button
                        className="icon-btn"
                        title="编辑"
                        aria-label={`编辑 ${m.name}`}
                        onClick={() => setEditing(m)}
                      >
                        <Pencil size={15} />
                      </button>
                      {!self && (
                        <button
                          className="icon-btn"
                          title={m.active ? '停用' : '启用'}
                          aria-label={`${m.active ? '停用' : '启用'} ${m.name}`}
                          onClick={() => setToggling(m)}
                        >
                          {m.active ? <UserX size={15} /> : <UserCheck size={15} />}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <Presence>
        {editing && (
          <MemberDialog
            row={editing === 'new' ? null : editing}
            depts={depts ?? []}
            defaultDept={typeof filter === 'number' ? filter : null}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {toggling && (
          <ToggleDialog
            row={toggling}
            onClose={() => setToggling(null)}
            onSaved={() => {
              setToggling(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {managing && (
          <DepartmentsDialog
            depts={depts ?? []}
            onClose={() => setManaging(false)}
            onChanged={() => {
              reload();
              if (typeof filter === 'number') setFilter('all');
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function MemberDialog({
  row,
  depts,
  defaultDept,
  onClose,
  onSaved,
}: {
  row: Member | null;
  depts: Department[];
  defaultDept: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { me, refresh } = useSession();
  const toast = useToast();
  const self = row?.id === me.member.id;
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    name: row?.name ?? '',
    phone: row?.phone ?? '',
    role: row?.role ?? ('member' as Role),
    department_id: row ? row.department_id : defaultDept,
  });
  const v = useValidation({
    name: needText(f.name, '姓名'),
    phone: !row && (!f.phone ? '请填写手机号' : !isMobile(f.phone) && '手机号要 11 位，1 开头'),
  });
  const submit = async () => {
    if (!v.check()) return;
    setBusy(true);
    try {
      if (row) {
        const json = self
          ? { name: f.name.trim(), department_id: f.department_id }
          : { name: f.name.trim(), department_id: f.department_id, role: f.role };
        await api(`/api/enterprise/members/${row.id}`, { method: 'PATCH', json });
        toast('已保存');
        if (self) refresh();
      } else {
        await api('/api/enterprise/members', { method: 'POST', json: { ...f, name: f.name.trim() } });
        toast(`已添加 ${f.name.trim()}，请告诉对方用 ${f.phone} 登录企业端`);
      }
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={row ? `编辑 ${row.name}` : '添加成员'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy} onClick={submit}>
            {busy ? '保存中…' : row ? '保存' : '添加'}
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
          label="手机号"
          required={!row}
          error={v.err('phone')}
          hint={row ? '登录用的手机号不能改；换号请停用后用新号重新添加' : '对方用这个手机号收验证码登录'}
        >
          <input
            className="input"
            inputMode="numeric"
            maxLength={11}
            value={f.phone}
            disabled={Boolean(row)}
            onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '') })}
          />
        </Field>
        <Field label="部门" hint={depts.length ? undefined : '还没有部门，可以先在「管理部门」里建'}>
          <select
            className="input"
            value={f.department_id ?? ''}
            onChange={(e) => setF({ ...f, department_id: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">不分部门</option>
            {depts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="角色" required hint={self ? '不能改自己的角色，请让另一位管理员来改' : undefined}>
          <select
            className="input"
            value={f.role}
            disabled={self}
            onChange={(e) => setF({ ...f, role: e.target.value as Role })}
          >
            {Object.entries(ROLE_NAMES).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function ToggleDialog({ row, onClose, onSaved }: { row: Member; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const stop = row.active;
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/api/enterprise/members/${row.id}`, { method: 'PATCH', json: { active: !stop } });
      toast(stop ? `已停用 ${row.name}` : `已启用 ${row.name}`);
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={stop ? `停用 ${row.name}？` : `启用 ${row.name}？`}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className={`btn ${stop ? 'danger' : 'primary'}`} disabled={busy} onClick={submit}>
            {stop ? '停用' : '启用'}
          </button>
        </>
      }
    >
      <p className="mb-confirm">
        {stop
          ? '停用后马上生效：正在用的页面会退出，也收不到登录验证码。他上传的会议录音和文档保留，随时可以重新启用。'
          : `启用后 ${row.name} 可以用 ${row.phone} 收验证码登录。`}
      </p>
    </Modal>
  );
}

function DepartmentsDialog({
  depts,
  onClose,
  onChanged,
}: {
  depts: Department[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [list, setList] = useState(depts);
  const [adding, setAdding] = useState('');
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (path: string, method: string, json?: unknown, done?: string) => {
    setBusy(true);
    try {
      setList(await api<Department[]>(path, { method, json }));
      onChanged();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast((e as Error).message, 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="管理部门"
      onClose={onClose}
      width={480}
      footer={
        <button className="btn" onClick={onClose}>
          完成
        </button>
      }
    >
      <form
        className="mb-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (adding.trim() && (await run('/api/enterprise/departments', 'POST', { name: adding.trim() })))
            setAdding('');
        }}
      >
        <input
          className="input"
          placeholder="新部门名称，如：市场部"
          maxLength={40}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          autoFocus
        />
        <button className="btn primary" disabled={busy || !adding.trim()}>
          <Plus size={16} />
          添加
        </button>
      </form>
      {!list.length ? (
        <Empty>还没有部门</Empty>
      ) : (
        <ul className="mb-depts">
          {list.map((d) =>
            renaming?.id === d.id ? (
              <li key={d.id}>
                <form
                  className="mb-add"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await run(`/api/enterprise/departments/${d.id}`, 'PATCH', { name: renaming.name.trim() }))
                      setRenaming(null);
                  }}
                >
                  <input
                    className="input"
                    maxLength={40}
                    value={renaming.name}
                    onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                    autoFocus
                  />
                  <button className="btn primary" disabled={busy || !renaming.name.trim()}>
                    保存
                  </button>
                  <button type="button" className="btn" onClick={() => setRenaming(null)}>
                    取消
                  </button>
                </form>
              </li>
            ) : (
              <li key={d.id}>
                <span className="mb-dept-name">{d.name}</span>
                <span className="muted">{d.members} 人</span>
                <button
                  className="icon-btn"
                  title="改名"
                  aria-label={`给 ${d.name} 改名`}
                  onClick={() => setRenaming({ id: d.id, name: d.name })}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="icon-btn"
                  title="删除"
                  aria-label={`删除 ${d.name}`}
                  disabled={busy}
                  onClick={() => run(`/api/enterprise/departments/${d.id}`, 'DELETE', undefined, `已删除 ${d.name}`)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      <p className="muted small mb-tip">部门里还有成员（含已停用的）时不能删，先把他们调到别的部门。</p>
    </Modal>
  );
}
