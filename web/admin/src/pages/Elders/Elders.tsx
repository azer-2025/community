import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Contact, Elder } from '../../api/elders';
import type { HouseOption } from '../../api/houses';
import {
  Badge,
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
import './elders.css';

export default function Elders() {
  const { can, meta } = useSession();
  const [list, reload] = useLoad(() => api<Elder[]>('/api/elders'));
  const [openId, setOpenId] = useState<number | 'new' | null>(null);
  const checked = list?.filter((e) => e.checked_in_today).length ?? 0;

  return (
    <div className="page">
      <PageHead
        title="老人与家属"
        sub={list ? `共 ${list.length} 位 · 今日已报平安 ${checked} 位 · 健康信息仅在单独同意后保存` : ''}
        actions={
          can('manager') && (
            <button className="btn primary" onClick={() => setOpenId('new')}>
              <Plus size={16} />
              新建档案
            </button>
          )
        }
      />
      <div className="card">
        {!list ? (
          <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>老人</th>
                <th>房屋</th>
                <th>今日报平安</th>
                <th>呼救设备</th>
                <th>第一联系人</th>
                <th>授权</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id} className="clickable" onClick={() => setOpenId(e.id)}>
                  <td>
                    <div className="person">
                      <span className="avatar sm pink">{e.name[0]}</span>
                      <div>
                        <strong>{e.name}</strong>
                        <span className="sub">
                          {e.age} 岁{e.lives_alone ? ' · 独居' : ''}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{e.house}</td>
                  <td>
                    {e.checked_in_today ? (
                      <Badge tone="green" dot>
                        已报 · {e.checkin_time}
                      </Badge>
                    ) : (
                      <Badge tone="orange" dot>
                        未报 · 应 {e.checkin_time}
                      </Badge>
                    )}
                  </td>
                  <td className="mono">{e.device_id || '—'}</td>
                  <td>
                    {e.contacts[0] ? (
                      <>
                        <div>
                          {e.contacts[0].relation} {e.contacts[0].name}
                        </div>
                        <span className="sub">{e.contacts[0].phone}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <div className="tags">
                      {e.consent_at ? <Badge tone="green">授权书</Badge> : <Badge tone="red">未签授权书</Badge>}
                      {e.health_consent ? <Badge tone="teal">健康信息</Badge> : <Badge>健康信息未同意</Badge>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Presence>
        {openId && (
          <ElderDialog
            id={openId}
            editable={can('manager')}
            alertKind={meta.alert_kind}
            onClose={() => setOpenId(null)}
            onSaved={() => {
              setOpenId(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function ElderDialog({
  id,
  editable,
  alertKind,
  onClose,
  onSaved,
}: {
  id: number | 'new';
  editable: boolean;
  alertKind: Record<string, string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [elder] = useLoad(() => (id === 'new' ? Promise.resolve(null) : api<Elder>(`/api/elders/${id}`)));
  const [houses] = useLoad(() => api<HouseOption[]>('/api/houses/options'));
  if (elder === undefined || !houses)
    return (
      <Modal title="档案" onClose={onClose}>
        <Loading />
      </Modal>
    );
  return (
    <ElderForm
      elder={elder}
      houses={houses}
      editable={editable}
      alertKind={alertKind}
      onClose={onClose}
      onSaved={onSaved}
      toast={toast}
    />
  );
}

function ElderForm({
  elder,
  houses,
  editable,
  alertKind,
  onClose,
  onSaved,
  toast,
}: {
  elder: Elder | null;
  houses: HouseOption[];
  editable: boolean;
  alertKind: Record<string, string>;
  onClose: () => void;
  onSaved: () => void;
  toast: ReturnType<typeof useToast>;
}) {
  const [f, setF] = useState({
    house_id: elder?.house_id ?? 0,
    resident_id: elder?.resident_id ?? null,
    name: elder?.name ?? '',
    age: elder?.age ?? 75,
    phone: elder?.phone ?? '',
    lives_alone: elder?.lives_alone ?? false,
    health_note: elder?.health_note ?? '',
    device_id: elder?.device_id ?? '',
    checkin_time: elder?.checkin_time ?? '09:00',
    consent_signed: Boolean(elder?.consent_at),
    health_consent: elder?.health_consent ?? false,
  });
  const [contacts, setContacts] = useState<Contact[]>(
    elder?.contacts.length ? elder.contacts : [{ name: '', phone: '', relation: '儿子' }],
  );
  const houseResidents = houses.find((h) => h.id === f.house_id)?.residents ?? [];
  const setC = (i: number, patch: Partial<Contact>) =>
    setContacts(contacts.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  const badContact = contacts.findIndex((c) => !c.name.trim() || !isMobile(c.phone));
  const v = useValidation({
    name: needText(f.name, '姓名'),
    age: (f.age < 50 || f.age > 120) && '年龄要在 50～120 岁之间',
    phone: f.phone && !isMobile(f.phone) && '电话要 11 位手机号，1 开头',
    house_id: !f.house_id && '请选择房屋',
    contacts: badContact >= 0 && `第 ${badContact + 1} 位联系人：姓名和 11 位手机号都要填`,
  });
  const submit = async () => {
    if (!v.check()) return;
    try {
      await api(elder ? `/api/elders/${elder.id}` : '/api/elders', {
        method: elder ? 'PUT' : 'POST',
        json: { ...f, contacts },
      });
      toast('档案已保存');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const ro = !editable;
  return (
    <Modal
      title={elder ? `${elder.name} 的档案` : '新建老人档案'}
      onClose={onClose}
      width={680}
      footer={
        editable ? (
          <>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn primary" onClick={submit}>
              保存
            </button>
          </>
        ) : undefined
      }
    >
      <fieldset disabled={ro} className="plain">
        <div className="form-grid three">
          <Field label="姓名" required error={v.err('name')}>
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="年龄" required error={v.err('age')}>
            <input
              className="input"
              type="number"
              min={50}
              max={120}
              value={f.age}
              onChange={(e) => setF({ ...f, age: +e.target.value })}
            />
          </Field>
          <Field label="本人电话" error={v.err('phone')} hint="选填">
            <input
              className="input"
              inputMode="numeric"
              maxLength={11}
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '') })}
            />
          </Field>
          <Field label="房屋" required error={v.err('house_id')}>
            <select
              className="input"
              value={f.house_id}
              onChange={(e) => setF({ ...f, house_id: +e.target.value, resident_id: null })}
            >
              <option value={0}>选择房屋</option>
              {houses.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="老人本人在台账里是" hint="用药、问诊靠它找到这份档案和家属">
            <select
              className="input"
              value={f.resident_id ?? 0}
              disabled={!f.house_id}
              onChange={(e) => setF({ ...f, resident_id: +e.target.value || null })}
            >
              <option value={0}>不在居民档案里</option>
              {houseResidents.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}（{r.relation}）
                </option>
              ))}
            </select>
          </Field>
          <Field label="呼救设备编号" hint="还没装设备可以先空着">
            <input
              className="input mono"
              value={f.device_id}
              onChange={(e) => setF({ ...f, device_id: e.target.value })}
              placeholder="SOS-1001"
            />
          </Field>
          <Field label="每日报平安时间" required>
            <input
              className="input"
              type="time"
              value={f.checkin_time}
              onChange={(e) => setF({ ...f, checkin_time: e.target.value })}
            />
          </Field>
        </div>
        <div className="checks">
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.lives_alone}
              onChange={(e) => setF({ ...f, lives_alone: e.target.checked })}
            />
            独居
          </label>
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.consent_signed}
              onChange={(e) => setF({ ...f, consent_signed: e.target.checked })}
            />
            已签授权书{elder?.consent_at && <small className="muted">（{fmtTime(elder.consent_at, true)}）</small>}
          </label>
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.health_consent}
              onChange={(e) => setF({ ...f, health_consent: e.target.checked })}
            />
            健康信息单独同意
          </label>
        </div>
        {f.health_consent && (
          <Field label="健康备注" hint="值班告警时展示给值班员">
            <textarea
              className="input"
              rows={2}
              value={f.health_note}
              onChange={(e) => setF({ ...f, health_note: e.target.value })}
            />
          </Field>
        )}

        <h4 className="sec-title">
          家属联系人<em className="field-req">*</em> <small className="muted">按顺序拨打，第一位最先通知</small>
        </h4>
        {contacts.map((c, i) => (
          <div className="contact-row" key={i}>
            <span className="idx">{i + 1}</span>
            <input
              className="input"
              placeholder="姓名"
              value={c.name}
              onChange={(e) => setC(i, { name: e.target.value })}
            />
            <input
              className="input"
              placeholder="手机号"
              inputMode="numeric"
              maxLength={11}
              value={c.phone}
              onChange={(e) => setC(i, { phone: e.target.value.replace(/\D/g, '') })}
            />
            <select className="input" value={c.relation} onChange={(e) => setC(i, { relation: e.target.value })}>
              {['儿子', '女儿', '儿媳', '女婿', '孙子', '孙女', '配偶', '其他'].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            {editable && contacts.length > 1 && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setContacts(contacts.filter((_, j) => j !== i))}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        ))}
        {v.err('contacts') && <p className="field-error elders-contacts-error">{v.err('contacts')}</p>}
        {editable && contacts.length < 4 && (
          <button
            type="button"
            className="btn sm"
            onClick={() => setContacts([...contacts, { name: '', phone: '', relation: '女儿' }])}
          >
            <Plus size={14} />
            添加联系人
          </button>
        )}
      </fieldset>

      {elder?.alerts && elder.alerts.length > 0 && (
        <>
          <h4 className="sec-title">告警记录</h4>
          <ul className="list compact">
            {elder.alerts.map((a) => (
              <li key={a.id}>
                <Badge tone={a.kind === 'sos' ? 'red' : 'orange'}>{alertKind[a.kind]}</Badge>
                <div className="list-main">
                  <span>
                    {fmtTime(a.created_at)} · {a.outcome || '处置中'}
                  </span>
                </div>
                <span className="muted">{a.handled_by}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
