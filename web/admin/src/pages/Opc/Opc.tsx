import { useState } from 'react';
import { api } from '../../api/client';
import { Badge, Empty, Loading, Modal, PageHead, Segmented, type Tone, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './opc.css';

/** 后端 backend/app/routers/opc.py 的后台接口（D-124、D-140；代码里的域名还叫 opc） */
const BASE = '/api/opc/admin';

interface AdminStudio {
  id: number;
  name: string;
  field_name: string;
  intro: string;
  available: string;
  services: { name: string; price: string }[];
  tags: string[];
  owner: { nickname: string; where: string };
  done: number;
  days: number;
  pinned: boolean;
  status: 'pending' | 'approved' | 'rejected';
  status_name: string;
  reject_reason: string;
  updated_at: string;
  resident: { name: string; house: string };
  /** D-149：本人照片、作品、资质证书（证书只有后台和本人看得到）、从业年限、服务方式 */
  avatar: Photo | null;
  works: Photo[];
  certs: Photo[];
  years: number | null;
  scope_names: string[];
}
interface Photo {
  id: number;
  url: string;
  thumb: string;
}
const STATUS_TONE: Record<AdminStudio['status'], Tone> = { pending: 'orange', approved: 'green', rejected: 'red' };
type Filter = 'all' | 'pending' | 'approved' | 'pinned';
const SHOWN: Record<Filter, (s: AdminStudio) => boolean> = {
  all: () => true,
  pending: (s) => s.status === 'pending',
  approved: (s) => s.status === 'approved',
  pinned: (s) => s.pinned,
};

/**
 * 接单手艺人（D-124、D-140）：居民端「接单赚钱」的后台。主页审核（通过就上线；不通过写原因，居民收到站内信），
 * 推荐置顶（口碑好的手艺人排在居民端最前面、标「推荐」，同时有上限）。物业客服、物业管家做社区运营，平台管理员都能用。
 */
export default function Opc() {
  return (
    <div className="page">
      <PageHead title="接单手艺人" sub="居民端「接单赚钱」：手艺人主页审核、推荐置顶" />
      <Studios />
    </div>
  );
}

function Studios() {
  const toast = useToast();
  const [data, reload, error] = useLoad(
    () => api<{ items: AdminStudio[]; pinned_max: number }>(`${BASE}/studios`),
    [],
    true,
  );
  const [filter, setFilter] = useState<Filter>('all');
  const [rejecting, setRejecting] = useState<AdminStudio | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(0);

  const review = async (s: AdminStudio, approve: boolean, why = '') => {
    setBusy(s.id);
    try {
      await api(`${BASE}/studios/${s.id}/review`, { method: 'POST', json: { approve, reason: why } });
      toast(approve ? `「${s.name}」已上线，居民收到了消息` : '已退回，居民收到了原因');
      setRejecting(null);
      setReason('');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(0);
  };

  const pin = async (s: AdminStudio, pinned: boolean) => {
    setBusy(s.id);
    try {
      await api(`${BASE}/studios/${s.id}/pin`, { method: 'PUT', json: { pinned } });
      toast(pinned ? `「${s.name}」排到居民端最前面了` : `「${s.name}」取消了推荐`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(0);
  };

  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const all = data.items;
  if (all.length === 0) return <Empty>还没有居民开手艺主页</Empty>;
  const pending = all.filter((s) => s.status === 'pending').length;
  const pinned = all.filter((s) => s.pinned).length;
  const shown = all.filter(SHOWN[filter]);
  return (
    <>
      <div className="op-tabs">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: '全部' },
            { value: 'pending', label: `待审核 ${pending}` },
            { value: 'approved', label: '已上线' },
            { value: 'pinned', label: `推荐 ${pinned}/${data.pinned_max}` },
          ]}
        />
      </div>
      <p className="op-count">
        共 {all.length} 位，<b>{pending}</b> 位待审核；推荐的排在居民端最前面，同时最多 {data.pinned_max} 位
      </p>
      {shown.length === 0 && <Empty>这一栏没有</Empty>}
      <div className="op-grid">
        {shown.map((s) => (
          <article key={s.id} className={`card op-studio-a st-${s.status}`}>
            <header>
              <h3>{s.name}</h3>
              <span className="op-badges">
                {s.pinned && <Badge tone="orange">推荐</Badge>}
                <Badge tone={STATUS_TONE[s.status]} dot>
                  {s.status_name}
                </Badge>
              </span>
            </header>
            <div className="op-meta">
              <Badge tone="blue">{s.field_name}</Badge>
              <span>
                {s.resident.name} · {s.resident.house}（昵称 {s.owner.nickname}）
              </span>
            </div>
            <p className="op-intro-a">{s.intro}</p>
            {(s.years !== null || s.scope_names.length > 0) && (
              <p className="op-dim">
                {s.years !== null && `从业 ${s.years} 年`}
                {s.years !== null && s.scope_names.length > 0 && ' · '}
                {s.scope_names.length > 0 && `服务方式：${s.scope_names.join('、')}`}
              </p>
            )}
            {s.available && <p className="op-dim">有空的时间：{s.available}</p>}
            {(s.avatar || s.works.length > 0 || s.certs.length > 0) && (
              <div className="op-photos-a">
                {[
                  ['本人照片', s.avatar ? [s.avatar] : []] as const,
                  ['作品', s.works] as const,
                  ['资质证书（居民看不到，审核用）', s.certs] as const,
                ].map(
                  ([label, list]) =>
                    list.length > 0 && (
                      <div key={label}>
                        <small>{label}</small>
                        <span>
                          {list.map((p) => (
                            <a key={p.id} href={p.url} target="_blank" rel="noreferrer" title="点开看大图">
                              <img src={p.thumb} alt={label} />
                            </a>
                          ))}
                        </span>
                      </div>
                    ),
                )}
              </div>
            )}
            <ul className="op-svcs-a">
              {s.services.map((v) => (
                <li key={v.name}>
                  <span>{v.name}</span>
                  <b>{v.price || '面议'}</b>
                </li>
              ))}
            </ul>
            {s.tags.length > 0 && <div className="op-tags-a">{s.tags.map((t) => `#${t}`).join('  ')}</div>}
            {s.status === 'rejected' && <p className="op-reason">退回原因：{s.reject_reason}</p>}
            <footer>
              <small>
                {s.status === 'approved'
                  ? `上线 ${s.days} 天 · 帮过邻居 ${s.done} 次`
                  : `提交于 ${fmtTime(s.updated_at)}`}
              </small>
              {s.status === 'approved' && (
                <button
                  className={`btn${s.pinned ? '' : ' primary'}`}
                  disabled={busy === s.id || (!s.pinned && pinned >= data.pinned_max)}
                  title={!s.pinned && pinned >= data.pinned_max ? `最多推荐 ${data.pinned_max} 位，先取消一位` : ''}
                  onClick={() => pin(s, !s.pinned)}
                >
                  {s.pinned ? '取消推荐' : '推荐置顶'}
                </button>
              )}
              {s.status === 'pending' && (
                <span className="op-acts">
                  <button className="btn" disabled={busy === s.id} onClick={() => setRejecting(s)}>
                    退回
                  </button>
                  <button className="btn primary" disabled={busy === s.id} onClick={() => review(s, true)}>
                    通过
                  </button>
                </span>
              )}
            </footer>
          </article>
        ))}
      </div>
      {rejecting && (
        <Modal
          title={`退回「${rejecting.name}」`}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRejecting(null)}>
                取消
              </button>
              <button
                className="btn danger"
                disabled={!reason.trim() || busy === rejecting.id}
                onClick={() => review(rejecting, false, reason)}
              >
                退回
              </button>
            </>
          }
        >
          <p className="op-modal-tip">写清楚哪里要改，居民会在站内信里看到，改好可以再提交。</p>
          <textarea
            className="input op-reason-in"
            rows={4}
            maxLength={100}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="比如：简介写得太简单，补上从业经历和收费标准"
          />
        </Modal>
      )}
    </>
  );
}
