import { Check, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Me } from '../../api/types';
import { Card, Field, LoadError, Loading, Modal, PageHead, Switch, useAction, useLoad } from '../../components/ui';
import { ago } from '../../format';
import { useSession } from '../../session';

/** 后台账号：管理员、运营、测试，不同角色只能进对应模块；测试只能看和调试。 */
export default function Users() {
  const { me, meta } = useSession();
  const { data, error, reload } = useLoad(() => api<Me[]>('/api/tenants/users'));
  const [edit, setEdit] = useState<Me | 'new' | null>(null);
  const admin = me.role === 'admin';
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead
        title="账号权限"
        sub="区分管理员、运营、测试，不同人只能操作对应模块"
        actions={
          admin && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新增账号
            </button>
          )
        }
      />
      <div className="grid g-2-1">
        <Card flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>账号</th>
                  <th>角色</th>
                  <th>状态</th>
                  <th>最近登录</th>
                  {admin && <th />}
                </tr>
              </thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u.id} style={u.active ? undefined : { opacity: 0.55 }}>
                    <td className="nowrap">
                      <div className="row">
                        <span className="avatar" style={{ width: 28, height: 28, fontSize: 12 }}>
                          {u.name.slice(-1)}
                        </span>
                        <div>
                          <span className="cell-title">{u.name}</span>
                          <span className="cell-sub mono">{u.username}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`tag ${u.role === 'admin' ? 'solid' : u.role === 'operator' ? 'soft' : ''}`}>
                        {u.role_name}
                      </span>
                    </td>
                    <td>{u.active ? '正常' : <span className="muted">已停用</span>}</td>
                    <td className="nowrap muted">{ago(u.last_login_at)}</td>
                    {admin && (
                      <td className="r">
                        <button className="icon-btn" title="编辑" onClick={() => setEdit(u)}>
                          <Pencil size={15} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="角色能进的模块" flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>模块</th>
                  {Object.values(meta.roles).map((r) => (
                    <th key={r} className="c">
                      {r}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(meta.modules).map(([k, v]) => (
                  <tr key={k}>
                    <td className="nowrap">{v}</td>
                    {Object.keys(meta.roles).map((r) => (
                      <td key={r} className="c">
                        {meta.role_modules[r].includes(k) ? <Check size={15} /> : <span className="muted">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ padding: '10px 18px 14px' }}>
            测试角色只能查看、调试和复核，不能改配置、发布和处理告警。
          </p>
        </Card>
      </div>
      {edit && <UserEdit u={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}

function UserEdit({ u, onClose, onSaved }: { u: Me | null; onClose: () => void; onSaved: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    username: u?.username ?? '',
    name: u?.name ?? '',
    role: u?.role ?? 'operator',
    active: u?.active ?? true,
    password: '',
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title={u ? `编辑账号：${u.username}` : '新增账号'}
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim() || (!u && (!f.username || f.password.length < 8))}
            onClick={async () => {
              const r = await run(
                () =>
                  api(u ? `/api/tenants/users/${u.id}` : '/api/tenants/users', { method: u ? 'PUT' : 'POST', json: f }),
                '已保存',
              );
              if (r) {
                onSaved();
                close();
              }
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="用户名" required help="小写字母、数字、下划线" htmlFor="u-un">
          <input
            id="u-un"
            className="input mono"
            value={f.username}
            disabled={!!u}
            onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })}
          />
        </Field>
        <Field label="姓名" required htmlFor="u-name">
          <input id="u-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="角色" htmlFor="u-role">
          <select
            id="u-role"
            className="select"
            value={f.role}
            onChange={(e) => setF({ ...f, role: e.target.value as Me['role'] })}
          >
            {Object.entries(meta.roles).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label={u ? '重置密码' : '初始密码'} required={!u} help={u ? '不改就留空' : '至少 8 位'} htmlFor="u-pw">
          <input
            id="u-pw"
            className="input"
            type="password"
            value={f.password}
            onChange={(e) => setF({ ...f, password: e.target.value })}
          />
        </Field>
        {u && (
          <div className="field">
            <span className="label">启用</span>
            <Switch label="启用" on={f.active} onChange={(v) => setF({ ...f, active: v })} />
          </div>
        )}
      </div>
    </Modal>
  );
}
