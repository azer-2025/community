import { Pencil, Play, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { Plan } from '../../api/types';
import {
  Card,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  MultiChips,
  PageHead,
  Switch,
  useAction,
  useLoad,
} from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';

/** 巡检计划：定期从指定场景抽样进抽检池（如每周抽查养老、物业费相关对话）。 */
export default function Plans() {
  const { me } = useSession();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api<Plan[]>('/api/risk/plans'));
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  const { run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead
        title="巡检计划"
        sub="定期抽样进抽检池；到期的计划会标出来，点「执行」立即抽"
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 新建计划
            </button>
          )
        }
      />
      {data.length === 0 ? (
        <Card>
          <Empty>还没有巡检计划</Empty>
        </Card>
      ) : (
        <div className="grid g3">
          {data.map((p) => (
            <Card
              key={p.id}
              title={p.name}
              extra={
                <>
                  {p.due && <span className="tag warn">到期</span>}
                  {me.can_write && (
                    <button className="icon-btn" title="编辑" onClick={() => setEdit(p)}>
                      <Pencil size={15} />
                    </button>
                  )}
                </>
              }
            >
              <p className="sub">{p.note || '—'}</p>
              <dl className="kv" style={{ margin: '14px 0 0', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                <div>
                  <dt>场景</dt>
                  <dd>{p.scene_names.join('、') || '全部'}</dd>
                </div>
                <div>
                  <dt>频率 / 每次</dt>
                  <dd>
                    每 {p.every_days} 天 / {p.sample_size} 条
                  </dd>
                </div>
                <div>
                  <dt>上次执行</dt>
                  <dd>{dt(p.last_run_at)}</dd>
                </div>
                <div>
                  <dt>下次</dt>
                  <dd>{p.enabled ? dt(p.next_run_at) : '已暂停'}</dd>
                </div>
                <div>
                  <dt>负责人</dt>
                  <dd>{p.owner?.name ?? '—'}</dd>
                </div>
              </dl>
              {me.can_write && (
                <div className="row" style={{ marginTop: 16 }}>
                  <button
                    className="btn sm primary"
                    disabled={!p.enabled}
                    onClick={() =>
                      run(() => api<{ picked: number }>(`/api/risk/plans/${p.id}/run`, { method: 'POST' })).then(
                        (r) => {
                          if (r) {
                            reload();
                            navigate('/risk/reviews');
                          }
                        },
                      )
                    }
                  >
                    <Play size={13} /> 执行并去复核
                  </button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      {edit && <PlanEdit p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}

function PlanEdit({ p, onClose, onSaved }: { p: Plan | null; onClose: () => void; onSaved: () => void }) {
  const { meta, me } = useSession();
  const [f, setF] = useState({
    name: p?.name ?? '',
    scenes: p?.scenes ?? [],
    agent_ids: p?.agent_ids ?? [],
    every_days: p?.every_days ?? 7,
    sample_size: p?.sample_size ?? 20,
    owner_id: p?.owner?.id ?? me.id,
    enabled: p?.enabled ?? true,
    note: p?.note ?? '',
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title={p ? '编辑巡检计划' : '新建巡检计划'}
      onClose={onClose}
      width={600}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim()}
            onClick={async () => {
              const r = await run(
                () => api(p ? `/api/risk/plans/${p.id}` : '/api/risk/plans', { method: p ? 'PUT' : 'POST', json: f }),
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
        <Field label="计划名称" required full htmlFor="pl-name">
          <input id="pl-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <div className="field full">
          <span className="label">场景（不选 = 全部）</span>
          <MultiChips
            options={Object.entries(meta.scenes).map(([k, v]) => ({ value: k, label: v }))}
            value={f.scenes}
            onChange={(v) => setF({ ...f, scenes: v })}
          />
        </div>
        <Field label="每隔几天" htmlFor="pl-every">
          <input
            id="pl-every"
            type="number"
            min={1}
            max={90}
            className="input"
            value={f.every_days}
            onChange={(e) => setF({ ...f, every_days: Number(e.target.value) })}
          />
        </Field>
        <Field label="每次抽几条" htmlFor="pl-size">
          <input
            id="pl-size"
            type="number"
            min={1}
            max={200}
            className="input"
            value={f.sample_size}
            onChange={(e) => setF({ ...f, sample_size: Number(e.target.value) })}
          />
        </Field>
        <Field label="负责人" htmlFor="pl-owner">
          <select
            id="pl-owner"
            className="select"
            value={f.owner_id}
            onChange={(e) => setF({ ...f, owner_id: Number(e.target.value) })}
          >
            {meta.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="field">
          <span className="label">启用</span>
          <Switch label="启用" on={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
        </div>
        <Field label="说明" full htmlFor="pl-note">
          <input id="pl-note" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
