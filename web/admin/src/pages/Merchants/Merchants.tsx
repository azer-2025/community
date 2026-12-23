import { ImageOff, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { MerchantDetail, MerchantMeta, MerchantPage, MerchantStatus, ReviewAction } from '../../api/merchants';
import {
  Badge,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Pager,
  Presence,
  Segmented,
  type Tone,
  useLoad,
  useToast,
} from '../../components';
import { fmtTime } from '../../format';
import './merchants.css';

const PAGE_SIZE = 30;
const STATUS_TONE: Record<MerchantStatus, Tone> = {
  pending: 'orange',
  approved: 'green',
  rejected: 'red',
  disabled: 'gray',
};
/** 每种状态下详情里能点的按钮，次要的在前、主要的在后 */
const ACTIONS: Record<MerchantStatus, ReviewAction[]> = {
  pending: ['reject', 'approve'],
  approved: ['disable'],
  rejected: [],
  disabled: ['enable'],
};

/** 商户审核（B2-34）：商户在商户端申请入驻后，物业管家在这里看资料，通过或驳回；已通过的可以停用、恢复。 */
export default function Merchants() {
  const [meta] = useLoad(() => api<MerchantMeta>('/api/merchants/meta'));
  const [status, setStatus] = useState<MerchantStatus | ''>('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [data, reload, loadError] = useLoad(
    () =>
      api<MerchantPage>(
        `/api/merchants?${new URLSearchParams({ status, q: query, page: String(page), size: String(PAGE_SIZE) })}`,
      ),
    [status, query, page],
  );
  // 商户端提交申请后不用手动刷新：页面在前台、没开详情时每 10 秒拉一次待审核列表
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && open === null) reload();
    }, 10_000);
    return () => clearInterval(timer);
  }, [open, reload]);
  if (!meta) return <Loading />;
  const statuses = Object.keys(meta.status) as MerchantStatus[];
  const all = data ? statuses.reduce((n, s) => n + data.counts[s], 0) : '';
  return (
    <div className="page">
      <PageHead
        title="商户审核"
        sub="社区周边商户在商户端申请入驻，审核通过后才能用经营日报、营销内容这些功能；页面每 10 秒自动刷新待审核列表。"
        actions={
          <button className="btn" onClick={reload}>
            刷新
          </button>
        }
      />
      <div className="toolbar">
        <Segmented
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: '' as const, label: `全部 ${all}` },
            ...statuses.map((s) => ({ value: s, label: `${meta.status[s]} ${data?.counts[s] ?? ''}` })),
          ]}
        />
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            setPage(1);
          }}
        >
          <Search size={15} />
          <input placeholder="商户名称 / 信用代码 / 联系电话" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>
      <div className="card">
        {loadError ? (
          <Empty>商户列表没加载出来：{loadError}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>{status === 'pending' ? '没有待审核的商户' : '没有符合条件的商户'}</Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>商户</th>
                  <th>类别</th>
                  <th>联系人</th>
                  <th className="r">门店</th>
                  <th>提交时间</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((m) => (
                  <tr key={m.id} className="clickable" onClick={() => setOpen(m.id)}>
                    <td>
                      <strong>{m.name}</strong>
                      <span className="sub mono-soft">{m.credit_code}</span>
                    </td>
                    <td className="nowrap">{m.category}</td>
                    <td className="nowrap">
                      {m.contact_name}
                      <span className="sub">{m.contact_phone}</span>
                    </td>
                    <td className="r">{m.stores}</td>
                    <td className="nowrap muted">{fmtTime(m.created_at, true)}</td>
                    <td className="nowrap">
                      <Badge tone={STATUS_TONE[m.status]} dot>
                        {m.status_name}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} size={data.size} total={data.total} unit="家" onChange={setPage} />
          </>
        )}
      </div>
      <Presence>
        {open && (
          <MerchantDialog
            id={open}
            meta={meta}
            onClose={() => setOpen(null)}
            onChanged={() => {
              setOpen(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function MerchantDialog({
  id,
  meta,
  onClose,
  onChanged,
}: {
  id: number;
  meta: MerchantMeta;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [m] = useLoad(() => api<MerchantDetail>(`/api/merchants/${id}`), [id]);
  const [asking, setAsking] = useState<ReviewAction | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (action: ReviewAction) => {
    const rule = meta.review[action];
    if (rule.reason && asking !== action) {
      setAsking(action);
      setReason('');
      setError('');
      return;
    }
    if (rule.reason && !reason.trim()) {
      setError(`请写明${rule.name}原因`);
      return;
    }
    setBusy(true);
    try {
      const r = await api<MerchantDetail>(`/api/merchants/${id}/review`, {
        method: 'POST',
        json: { action, reason },
      });
      toast(`已${rule.name}「${r.name}」`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const actions = m ? ACTIONS[m.status] : [];
  return (
    <Modal
      title={m ? m.name : '商户'}
      onClose={onClose}
      width={680}
      footer={
        actions.length > 0 && (
          <>
            {asking && (
              <button className="btn" onClick={() => setAsking(null)} disabled={busy}>
                取消
              </button>
            )}
            {actions
              .filter((a) => !asking || a === asking)
              .map((a) => {
                const primary = a === 'approve' || a === 'enable' || a === asking;
                const danger = a === 'reject' || a === 'disable';
                const noLicense = a === 'approve' && !m?.license_url; // 通过前要先有营业执照照片（D-228）
                return (
                  <button
                    key={a}
                    className={`btn${primary ? (danger ? ' danger' : ' primary') : ''}`}
                    onClick={() => act(a)}
                    disabled={busy || noLicense}
                    title={noLicense ? '还没上传营业执照照片，不能通过；可以驳回让店长补传' : undefined}
                  >
                    {asking === a ? `确认${meta.review[a].name}` : meta.review[a].name}
                  </button>
                );
              })}
          </>
        )
      }
    >
      {!m ? (
        <Loading />
      ) : (
        <div className="mer-detail">
          <div className="mer-kv">
            <div>
              <span>状态</span>
              <Badge tone={STATUS_TONE[m.status]} dot>
                {m.status_name}
              </Badge>
            </div>
            <div>
              <span>统一社会信用代码</span>
              <b className="mono">{m.credit_code}</b>
            </div>
            <div>
              <span>经营类别</span>
              <b>{m.category}</b>
            </div>
            <div>
              <span>联系人</span>
              <b>
                {m.contact_name} {m.contact_phone}
              </b>
            </div>
            <div>
              <span>提交时间</span>
              <b>{fmtTime(m.created_at, true)}</b>
            </div>
            <div>
              <span>审核</span>
              <b>{m.reviewed_at ? `${m.reviewer ?? ''} ${fmtTime(m.reviewed_at, true)}` : '—'}</b>
            </div>
          </div>
          {m.status === 'rejected' && m.reject_reason && (
            <p className="mer-reason">
              驳回原因：{m.reject_reason}
              <small>店长在商户端改好资料重新提交后，会回到「待审核」。</small>
            </p>
          )}

          <h4 className="sec-title">营业执照</h4>
          {m.license_url ? (
            <a href={m.license_url} target="_blank" rel="noreferrer" className="mer-license">
              <img src={m.license_url} alt={`${m.name}的营业执照`} />
            </a>
          ) : (
            <div className="mer-license none">
              <ImageOff size={22} strokeWidth={1.6} />
              没有上传营业执照照片，传了才能通过；可以驳回让店长在商户端补传
            </div>
          )}

          <h4 className="sec-title">
            门店<small className="muted">{m.store_list.length} 家</small>
          </h4>
          <ul className="mer-list">
            {m.store_list.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                <span>
                  {s.address}
                  {s.hours && ` · ${s.hours}`}
                  {s.phone && ` · ${s.phone}`}
                </span>
              </li>
            ))}
          </ul>

          <h4 className="sec-title">店长和店员</h4>
          <ul className="mer-list">
            {m.users.map((u) => (
              <li key={u.id} className={u.active ? '' : 'off'}>
                <strong>
                  {u.name || '未填姓名'}
                  <Badge tone={u.role === 'owner' ? 'teal' : 'blue'}>{u.role_name}</Badge>
                  {!u.active && <Badge>已停用</Badge>}
                </strong>
                <span>
                  {u.phone}
                  {u.store && ` · ${u.store}`}
                  {` · ${u.last_login_at ? `最近登录 ${fmtTime(u.last_login_at, true)}` : '还没登录过'}`}
                </span>
              </li>
            ))}
          </ul>

          {asking && (
            <div className="mer-ask">
              <Field
                label={`${meta.review[asking].name}原因`}
                required
                error={error}
                hint={
                  asking === 'reject'
                    ? '店长在商户端能看到，照着改资料，写清楚哪里不对'
                    : '记在操作日志里；停用后店长、店员都不能登录'
                }
              >
                <textarea
                  className="input"
                  rows={3}
                  maxLength={meta.reason_max}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setError('');
                  }}
                  autoFocus
                />
              </Field>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
