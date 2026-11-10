import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Community } from '../../api/types';
import { Card, Confirm, Field, LoadError, Loading, Modal, PageHead, useAction, useLoad } from '../../components/ui';
import { dt, n } from '../../format';
import { useSession } from '../../session';

type Row = Community & {
  agents: { id: number; name: string; gray: boolean; live: boolean }[];
  conversations_7d: number;
};

/** 小区（租户）：开通、停用小区服务，看每个小区开了哪些智能体。 */
export default function Communities() {
  const { me, reloadMeta } = useSession();
  const { data, error, reload } = useLoad(() => api<Row[]>('/api/tenants/communities'));
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [toggle, setToggle] = useState<Row | null>(null);
  const { run } = useAction();
  const admin = me.role === 'admin';
  const done = () => {
    reload();
    reloadMeta();
  };
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead
        title="小区管理"
        sub="按小区开通智能体平台能力；停用后该小区所有智能体不再提供服务"
        actions={
          admin && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Plus size={16} /> 开通小区
            </button>
          )
        }
      />
      <Card flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>小区</th>
                <th className="r">户数</th>
                <th>开通的智能体</th>
                <th className="r">近 7 天对话</th>
                <th>状态</th>
                <th>开通时间</th>
                {admin && <th className="r">操作</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id} style={c.active ? undefined : { opacity: 0.55 }}>
                  <td className="nowrap">
                    <span className="cell-title">{c.name}</span>
                    <span className="cell-sub">
                      {c.district} · 联系人 {c.contact || '—'}
                    </span>
                  </td>
                  <td className="r num">{n(c.households)}</td>
                  <td style={{ maxWidth: 380 }}>
                    <div className="chips" style={{ gap: 4 }}>
                      {c.agents.length === 0 && <span className="muted">未开通</span>}
                      {c.agents.map((a) => (
                        <span
                          key={a.id}
                          className={`tag ${a.live ? '' : 'dim'}`}
                          title={a.live ? '居民可用' : '当前不可用'}
                        >
                          {a.name}
                          {a.gray && ' · 灰度'}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="r num">{n(c.conversations_7d)}</td>
                  <td className="nowrap">
                    {!c.active ? (
                      <span className="tag dim">已停用</span>
                    ) : c.ai_enabled ? (
                      <span className="tag ok">服务中</span>
                    ) : (
                      <span className="tag danger">AI 已关停</span>
                    )}
                  </td>
                  <td className="nowrap muted">{dt(c.opened_at, true).slice(0, 10)}</td>
                  {admin && (
                    <td className="r nowrap">
                      <button className="icon-btn" title="编辑" onClick={() => setEdit(c)}>
                        <Pencil size={15} />
                      </button>
                      <button className="btn sm" onClick={() => setToggle(c)}>
                        {c.active ? '停用' : '恢复'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {edit && <CommunityEdit c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={done} />}
      {toggle && (
        <Confirm
          title={`${toggle.active ? '停用' : '恢复'}小区服务：${toggle.name}`}
          text={
            toggle.active
              ? '停用后该小区所有智能体立即不可用，居民看到兜底话术。'
              : '恢复后按各智能体的投放配置继续服务。'
          }
          okText={toggle.active ? '停用' : '恢复'}
          danger={toggle.active}
          need={toggle.active ? '停用原因' : undefined}
          onOk={(reason) =>
            run(
              () =>
                api(`/api/tenants/communities/${toggle.id}/toggle`, {
                  method: 'POST',
                  json: { active: !toggle.active, reason },
                }),
              '已更新',
            ).then((r) => {
              if (r) done();
              return r;
            })
          }
          onClose={() => setToggle(null)}
        />
      )}
    </div>
  );
}

function CommunityEdit({ c, onClose, onSaved }: { c: Community | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: c?.name ?? '',
    district: c?.district ?? '',
    households: c?.households ?? 0,
    contact: c?.contact ?? '',
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title={c ? '编辑小区' : '开通小区'}
      onClose={onClose}
      width={520}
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
                () =>
                  api(c ? `/api/tenants/communities/${c.id}` : '/api/tenants/communities', {
                    method: c ? 'PUT' : 'POST',
                    json: f,
                  }),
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
        <Field label="小区名称" required htmlFor="c-name">
          <input id="c-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="所属街道" htmlFor="c-dist">
          <input
            id="c-dist"
            className="input"
            value={f.district}
            onChange={(e) => setF({ ...f, district: e.target.value })}
          />
        </Field>
        <Field label="户数" htmlFor="c-hh">
          <input
            id="c-hh"
            type="number"
            min={0}
            className="input"
            value={f.households}
            onChange={(e) => setF({ ...f, households: Number(e.target.value) })}
          />
        </Field>
        <Field label="社区联系人" htmlFor="c-contact">
          <input
            id="c-contact"
            className="input"
            value={f.contact}
            onChange={(e) => setF({ ...f, contact: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
