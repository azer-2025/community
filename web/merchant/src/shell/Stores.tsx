import { Plus, Store as StoreIcon, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { addClerk, editClerk, editStore, getStaff, type StaffUser, type StoreFull } from '../api/merchant';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const short = (name: string) => name.match(/（(.+)）/)?.[1] ?? name;

/**
 * 门店与店员（D-218，docs/rules/merchant.md「门店与店员」）：店长改营业时间、电话、暂停营业；
 * 加店员、改名字和门店、停用（马上退出登录）和重新启用。店长才能进。
 */
export function Stores({ back }: { back: () => void }) {
  const [data, setData] = useState<{ stores: StoreFull[]; users: StaffUser[] } | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    getStaff().then(setData, (e: unknown) => setError(errorText(e)));
  }, []);
  const putStore = (s: StoreFull) =>
    setData((d) => d && { ...d, stores: d.stores.map((x) => (x.id === s.id ? s : x)) });
  const putUser = (u: StaffUser) =>
    setData(
      (d) =>
        d && {
          ...d,
          users: d.users.some((x) => x.id === u.id) ? d.users.map((x) => (x.id === u.id ? u : x)) : [...d.users, u],
        },
    );

  return (
    <SubPage title="门店与店员" back={back}>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!data && !error && <i className="sk mc-ord-sk" />}
      {data && (
        <>
          <div className="dm-sec">
            <b>门店</b>
          </div>
          {data.stores.map((s) => (
            <StoreCard key={s.id} store={s} onSaved={putStore} />
          ))}
          <div className="dm-sec">
            <b>账号</b>
            <span>{data.users.filter((u) => u.role === 'clerk' && u.active).length} 个在用的店员</span>
          </div>
          <div className="dm-group">
            {data.users.map((u) => (
              <UserRow key={u.id} u={u} stores={data.stores} onSaved={putUser} />
            ))}
          </div>
          {adding ? (
            <ClerkForm stores={data.stores} close={() => setAdding(false)} onSaved={putUser} />
          ) : (
            <button className="dm-btn dm-btn-l dm-full mc-add" onClick={() => setAdding(true)}>
              <Plus size={16} />
              加店员
            </button>
          )}
        </>
      )}
    </SubPage>
  );
}

function StoreCard({ store, onSaved }: { store: StoreFull; onSaved: (s: StoreFull) => void }) {
  const toast = useToast();
  const [hours, setHours] = useState(store.hours);
  const [phone, setPhone] = useState(store.phone);
  const [busy, setBusy] = useState(false);
  const save = (body: { hours?: string; phone?: string; is_open?: boolean }, done: string) => {
    setBusy(true);
    editStore(store.id, body)
      .then(
        (s) => {
          onSaved(s);
          setHours(s.hours);
          toast(done);
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const changed = hours !== store.hours || phone !== store.phone;
  return (
    <div className="dm-group mk-form">
      <div className="mc-st-h">
        <span className="dm-tile dm-c" style={tone(store.is_open ? TONE.teal : TONE.gray)}>
          <StoreIcon size={18} />
        </span>
        <span className="dm-tx">
          <b>{store.name}</b>
          <small>{store.address}</small>
        </span>
        <span className={`mc-badge${store.is_open ? '' : ' off'}`}>{store.is_open ? '营业中' : '暂停营业'}</span>
      </div>
      <label className="mk-f">
        <span>营业时间</span>
        <input className="mk-edit" value={hours} placeholder="07:00–21:00" onChange={(e) => setHours(e.target.value)} />
      </label>
      <label className="mk-f">
        <span>门店电话</span>
        <input className="mk-edit" value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} />
      </label>
      <div className="dm-two">
        <button
          className="dm-btn dm-btn-l"
          disabled={busy}
          onClick={() =>
            save({ is_open: !store.is_open }, store.is_open ? '已暂停营业，居民暂时下不了单' : '已恢复营业')
          }
        >
          {store.is_open ? '暂停营业' : '恢复营业'}
        </button>
        <button className="dm-btn" disabled={busy || !changed} onClick={() => save({ hours, phone }, '已保存')}>
          保存
        </button>
      </div>
    </div>
  );
}

function UserRow({ u, stores, onSaved }: { u: StaffUser; stores: StoreFull[]; onSaved: (u: StaffUser) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(u.name);
  const [store, setStore] = useState<number | null>(u.store_id);
  const [busy, setBusy] = useState(false);
  const save = (body: { name?: string; store_id?: number; active?: boolean }, done: string) => {
    setBusy(true);
    editClerk(u.id, body)
      .then(
        (x) => {
          onSaved(x);
          setOpen(false);
          toast(done);
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const clerk = u.role === 'clerk';
  return (
    <>
      <button className="dm-row" disabled={!clerk} onClick={() => setOpen((v) => !v)}>
        <span className="dm-tile dm-c" style={tone(u.active ? (clerk ? TONE.blue : TONE.orange) : TONE.gray)}>
          <UserRound size={18} />
        </span>
        <span className="dm-tx">
          <b>{u.name || `尾号 ${u.phone.slice(-4)}`}</b>
          <small>
            {u.role_name} · {u.store} · {u.phone}
          </small>
        </span>
        <span className={`mc-badge${u.active ? '' : ' off'}`}>{u.active ? '在用' : '已停用'}</span>
      </button>
      {open && (
        <div className="mc-edit">
          <label className="mk-f">
            <span>名字</span>
            <input className="mk-edit" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="mk-f">
            <span>所属门店</span>
            <StorePicker stores={stores} value={store} onChange={setStore} all={false} />
          </div>
          <div className="dm-two">
            <button
              className="dm-btn dm-btn-l"
              disabled={busy}
              onClick={() => save({ active: !u.active }, u.active ? '已停用，这个店员马上退出登录' : '已重新启用')}
            >
              {u.active ? '停用' : '重新启用'}
            </button>
            <button
              className="dm-btn"
              disabled={busy || !name.trim()}
              onClick={() =>
                save({ name, ...(store !== null && store !== u.store_id ? { store_id: store } : {}) }, '已保存')
              }
            >
              保存
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function ClerkForm({
  stores,
  close,
  onSaved,
}: {
  stores: StoreFull[];
  close: () => void;
  onSaved: (u: StaffUser) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [store, setStore] = useState<number | null>(stores[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const ok = name.trim() && /^1\d{10}$/.test(phone) && store !== null;
  const submit = () => {
    if (!ok || store === null) return;
    setBusy(true);
    addClerk({ name, phone, store_id: store })
      .then(
        (u) => {
          onSaved(u);
          close();
          toast(`已加上，${u.name}用这个手机号收验证码就能登录`);
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="dm-group mk-form">
      <label className="mk-f">
        <span>名字</span>
        <input className="mk-edit" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="mk-f">
        <span>手机号（登录用）</span>
        <input
          className="mk-edit"
          value={phone}
          inputMode="numeric"
          maxLength={11}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
        />
      </label>
      {stores.length > 1 && (
        <div className="mk-f">
          <span>在哪家门店</span>
          <StorePicker stores={stores} value={store} onChange={setStore} all={false} />
        </div>
      )}
      {stores.length === 1 && <p className="mc-note">在 {short(stores[0].name)}</p>}
      <div className="dm-two">
        <button className="dm-btn dm-btn-l" onClick={close}>
          取消
        </button>
        <button className="dm-btn" disabled={busy || !ok} onClick={submit}>
          加上
        </button>
      </div>
    </div>
  );
}
