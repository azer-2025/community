import { useState } from 'react';
import { ApiError } from '../../api/client';
import { addClerk, editClerk, editStore, getStaff, type StaffUser, type StoreFull } from '../../api/merchant';
import { Badge, Card, Empty, Field, Loading, Modal, PageHead, Presence, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './staff.css';

export default function Staff() {
  const [data, reload, error] = useLoad(getStaff, []);
  const [editingStore, setEditingStore] = useState<StoreFull | null>(null);
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [adding, setAdding] = useState(false);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="门店与员工" />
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
  const activeClerks = data.users.filter((u) => u.role === 'clerk' && u.active).length;

  return (
    <div className="page">
      <PageHead
        title="门店与员工"
        sub="店长管理门店资料、店员账号和权限：店员只看自己门店的订单和报告，改数据、发内容由店长把关。"
        actions={
          <button className="btn primary" onClick={() => setAdding(true)}>
            加店员
          </button>
        }
      />

      <Card title={`门店（${data.stores.length}）`} pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>门店</th>
                <th>地址</th>
                <th>电话</th>
                <th>营业时间</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.stores.map((s) => (
                <tr key={s.id}>
                  <td>
                    <b>{s.name}</b>
                  </td>
                  <td>{s.address}</td>
                  <td>{s.phone || <span className="muted">—</span>}</td>
                  <td>{s.hours || <span className="muted">—</span>}</td>
                  <td>
                    <Badge tone={s.is_open ? 'green' : 'gray'}>{s.is_open ? '营业中' : '暂停营业'}</Badge>
                  </td>
                  <td>
                    <button className="btn sm" onClick={() => setEditingStore(s)}>
                      编辑
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`员工（${activeClerks} 个在用的店员）`} pad={false} className="staff-users">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>姓名</th>
                <th>手机号</th>
                <th>角色</th>
                <th>所属门店</th>
                <th>最后登录</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'row-off'}>
                  <td>
                    <b>{u.name || `尾号 ${u.phone.slice(-4)}`}</b>
                  </td>
                  <td>{u.phone}</td>
                  <td>{u.role_name}</td>
                  <td>{u.store || '全部门店'}</td>
                  <td>
                    {u.last_login_at ? fmtTime(u.last_login_at, true) : <span className="muted">还没登录过</span>}
                  </td>
                  <td>
                    <Badge tone={u.active ? 'green' : 'gray'}>{u.active ? '在用' : '已停用'}</Badge>
                  </td>
                  <td>
                    {u.role === 'clerk' ? (
                      <button className="btn sm" onClick={() => setEditingUser(u)}>
                        编辑
                      </button>
                    ) : (
                      <span className="muted small">店长账号</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Presence>
        {editingStore && (
          <StoreForm
            store={editingStore}
            onClose={() => setEditingStore(null)}
            onSaved={() => {
              setEditingStore(null);
              reload();
            }}
          />
        )}
        {editingUser && (
          <ClerkEditForm
            user={editingUser}
            stores={data.stores}
            onClose={() => setEditingUser(null)}
            onSaved={() => {
              setEditingUser(null);
              reload();
            }}
          />
        )}
        {adding && (
          <ClerkAddForm
            stores={data.stores}
            onClose={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function StoreForm({ store, onClose, onSaved }: { store: StoreFull; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [hours, setHours] = useState(store.hours);
  const [phone, setPhone] = useState(store.phone);
  const [busy, setBusy] = useState(false);
  const save = (body: { hours?: string; phone?: string; is_open?: boolean }, done: string) => {
    setBusy(true);
    editStore(store.id, body).then(
      () => {
        setBusy(false);
        toast(done);
        onSaved();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '没有保存成功', 'err');
      },
    );
  };
  const changed = hours !== store.hours || phone !== store.phone;
  return (
    <Modal
      title={`${store.name} · 门店设置`}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              save({ is_open: !store.is_open }, store.is_open ? '已暂停营业，居民暂时下不了单' : '已恢复营业')
            }
          >
            {store.is_open ? '暂停营业' : '恢复营业'}
          </button>
          <button
            className="btn primary"
            disabled={busy || !changed}
            onClick={() => save({ hours, phone }, '门店资料已保存')}
          >
            保存
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="营业时间" hint="如 07:00–21:00">
          <input className="input" maxLength={60} value={hours} onChange={(e) => setHours(e.target.value)} />
        </Field>
        <Field label="门店电话">
          <input className="input" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
      </div>
      <p className={`staff-tip${store.is_open ? '' : ' warn'}`}>
        {store.is_open
          ? '暂停营业后，居民在周边好店下不了单；已经下的单照常处理。'
          : '现在暂停营业，重新营业后居民才能继续下单。'}
      </p>
    </Modal>
  );
}

function ClerkEditForm({
  user,
  stores,
  onClose,
  onSaved,
}: {
  user: StaffUser;
  stores: StoreFull[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [storeId, setStoreId] = useState(user.store_id ?? stores[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);
  const save = (body: { name?: string; store_id?: number; active?: boolean }, done: string) => {
    setBusy(true);
    editClerk(user.id, body).then(
      () => {
        setBusy(false);
        toast(done);
        onSaved();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '没有保存成功', 'err');
      },
    );
  };
  return (
    <Modal
      title={`${user.name || `尾号 ${user.phone.slice(-4)}`} · 店员账号`}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn"
            disabled={busy}
            onClick={() => save({ active: !user.active }, user.active ? '已停用，这个店员马上退出登录' : '已重新启用')}
          >
            {user.active ? '停用' : '重新启用'}
          </button>
          <button
            className="btn primary"
            disabled={busy || !name.trim()}
            onClick={() => save({ name, ...(storeId !== user.store_id ? { store_id: storeId } : {}) }, '已保存')}
          >
            保存
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="名字">
          <input className="input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="所属门店" required>
          <select className="input" value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="staff-tip">停用后这个店员马上退出登录、再登录不上；重新启用后用原手机号登录。</p>
    </Modal>
  );
}

function ClerkAddForm({ stores, onClose, onSaved }: { stores: StoreFull[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [storeId, setStoreId] = useState(stores[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    addClerk({ name: name.trim(), phone, store_id: storeId }).then(
      () => {
        setBusy(false);
        toast('店员加好了，用这个手机号登录');
        onSaved();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '没有添加成功', 'err');
      },
    );
  };
  return (
    <Modal
      title="加店员"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !name.trim() || phone.length !== 11} onClick={save}>
            {busy ? '保存中…' : '加上'}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="名字" required>
          <input className="input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="手机号" required hint="店员用这个手机号收验证码登录">
          <input
            className="input"
            inputMode="numeric"
            maxLength={11}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="所属门店" required>
          <select className="input" value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="staff-tip">一个手机号只能属于一个商户；已有商户账号的手机号加不了。</p>
    </Modal>
  );
}
