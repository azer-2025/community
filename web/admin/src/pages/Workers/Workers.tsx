import { Pencil, Phone, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Worker } from '../../api/workers';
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
import { WEEK } from '../../format';
import { useSession } from '../../session';
import './workers.css';

export default function Workers() {
  const { can, meta } = useSession();
  const [list, reload] = useLoad(() => api<Worker[]>('/api/workers'));
  const [editing, setEditing] = useState<Worker | 'new' | null>(null);
  const today = String(((new Date().getDay() + 6) % 7) + 1);
  const editable = can('supervisor');

  return (
    <div className="page">
      <PageHead
        title="师傅与排班"
        sub="派单时按技能匹配、今日在岗、手上工单少的优先推荐"
        actions={
          editable && (
            <button className="btn primary" onClick={() => setEditing('new')}>
              <Plus size={16} />
              添加师傅
            </button>
          )
        }
      />
      {!list ? (
        <Loading />
      ) : (
        <>
          <div className="card">
            <table className="table schedule">
              <thead>
                <tr>
                  <th>师傅</th>
                  <th>技能</th>
                  <th>负责区域</th>
                  {WEEK.map((w, i) => (
                    <th key={w} className={`c${String(i + 1) === today ? ' today' : ''}`}>
                      周{w}
                    </th>
                  ))}
                  <th className="c">手上工单</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <tr key={w.id} className={w.on_duty ? '' : 'row-off'}>
                    <td>
                      <div className="person">
                        <span className="avatar sm">{w.name[0]}</span>
                        <div>
                          <strong>{w.name}</strong>
                          <span className="sub">
                            <Phone size={11} /> {w.phone}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="tags">
                        {w.skills.map((s) => (
                          <Badge key={s} tone="blue">
                            {s}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td>{w.area || '—'}</td>
                    {WEEK.map((_, i) => {
                      const d = String(i + 1);
                      return (
                        <td key={d} className={`c${d === today ? ' today' : ''}`}>
                          {w.shift_days.includes(d) ? (
                            <i className="shift on" title="在岗" />
                          ) : (
                            <i className="shift" title="休息" />
                          )}
                        </td>
                      );
                    })}
                    <td className="c">
                      {w.on_duty ? (
                        <b className={w.open_tickets >= 4 ? 'red' : ''}>{w.open_tickets}</b>
                      ) : (
                        <Badge>停用</Badge>
                      )}
                    </td>
                    <td className="r">
                      {editable && (
                        <button className="icon-btn" title="编辑" onClick={() => setEditing(w)}>
                          <Pencil size={15} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="foot-note">
            圆点为排班在岗日；今日一列高亮。派单后 {meta.accept_timeout_minutes} 分钟内未接单算接单超时。
          </p>
        </>
      )}
      <Presence>
        {editing && (
          <WorkerDialog
            worker={editing === 'new' ? null : editing}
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

function WorkerDialog({
  worker,
  onClose,
  onSaved,
}: {
  worker: Worker | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { meta } = useSession();
  const toast = useToast();
  const [f, setF] = useState({
    name: worker?.name ?? '',
    phone: worker?.phone ?? '',
    skills: worker?.skills ?? [],
    area: worker?.area ?? '',
    shift_days: worker?.shift_days ?? '12345',
    on_duty: worker?.on_duty ?? true,
  });
  const toggle = (list: string, v: string) => (list.includes(v) ? list.replace(v, '') : list + v);
  const v = useValidation({
    name: needText(f.name, '姓名'),
    phone: !isMobile(f.phone) && (f.phone ? '手机号要 11 位，1 开头' : '请填写手机号'),
    skills: f.skills.length === 0 && '至少选一项技能，派单按技能匹配',
  });
  const submit = async () => {
    if (!v.check()) return;
    try {
      await api(worker ? `/api/workers/${worker.id}` : '/api/workers', { method: worker ? 'PUT' : 'POST', json: f });
      toast('已保存');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={worker ? `编辑 ${worker.name}` : '添加师傅'}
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
        <Field label="姓名" required error={v.err('name')}>
          <input
            className="input"
            value={f.name}
            maxLength={40}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="手机号" required error={v.err('phone')}>
          <input
            className="input"
            inputMode="numeric"
            maxLength={11}
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '') })}
          />
        </Field>
        <Field label="技能" wide required error={v.err('skills')}>
          <div className="chips">
            {meta.skills.map((s) => (
              <button
                type="button"
                key={s}
                className={`chip${f.skills.includes(s) ? ' on' : ''}`}
                onClick={() =>
                  setF({ ...f, skills: f.skills.includes(s) ? f.skills.filter((x) => x !== s) : [...f.skills, s] })
                }
              >
                {s}
              </button>
            ))}
          </div>
        </Field>
        <Field label="排班（在岗日）" wide hint={f.shift_days ? undefined : '一天都没选，这位师傅不会被自动派单'}>
          <div className="chips">
            {WEEK.map((w, i) => {
              const d = String(i + 1);
              return (
                <button
                  type="button"
                  key={d}
                  className={`chip${f.shift_days.includes(d) ? ' on' : ''}`}
                  onClick={() => setF({ ...f, shift_days: toggle(f.shift_days, d) })}
                >
                  周{w}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="负责区域" hint="选填">
          <input
            className="input"
            value={f.area}
            onChange={(e) => setF({ ...f, area: e.target.value })}
            placeholder="如：1 单元 / 全楼"
          />
        </Field>
        <Field label="状态">
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={f.on_duty}
              onChange={(e) => setF({ ...f, on_duty: e.target.checked })}
            />
            {f.on_duty ? '启用' : '停用（不参与派单）'}
          </label>
        </Field>
      </div>
    </Modal>
  );
}
