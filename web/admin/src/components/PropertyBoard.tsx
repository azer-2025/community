import { useState } from 'react';
import { api } from '../api/client';
import { PageHead, useLoad, useToast } from './index';
import './property.css';

type Row = {
  id: number;
  status: string;
  status_name?: string;
  title?: string;
  description?: string;
  price_fen?: number;
  category_name?: string;
  name?: string;
  house?: string;
  phone?: string;
  version?: number;
  review_note?: string;
  created_at?: string;
  photos?: (string | { url: string })[];
  text?: string;
  where?: string;
  assignee_id?: number;
  reporter?: { name: string; phone: string; house: string };
  carrier?: string;
  tracking_no?: string;
  phone_tail?: string;
  proxy_name?: string;
  proxy_tail?: string;
  aged?: boolean;
  note?: string;
  in_at?: string;
};
type Kind = 'houses' | 'items' | 'reports' | 'board';
const urls = {
  houses: '/api/property/houses',
  items: '/api/property/items',
  reports: '/api/gov/staff/reports',
  board: '/api/parcels/board',
};
const titles = { houses: '房屋认证', items: '商品审核', reports: '居民投诉与建议', board: '包裹处理' };
const labels: Record<string, string> = { pending: '待审核', approved: '已通过', rejected: '已驳回' };
export function HouseReview() {
  return <Board kind="houses" />;
}
export function ItemReview() {
  return <Board kind="items" />;
}
export function Board({ kind }: { kind: Kind }) {
  const [rows, reload, err] = useLoad(() => api<Row[]>(urls[kind]), [kind], true);
  const [staff] = useLoad(
    () => (kind === 'reports' ? api<{ name: string; id: number }[]>('/api/gov/staff/handlers') : Promise.resolve([])),
    [kind],
  );
  const [filter, setFilter] = useState('todo');
  const [q, setQ] = useState('');
  const list = rows?.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'todo'
          ? ['submitted', 'accepted', 'processing', 'pending', 'waiting', 'exception'].includes(r.status)
          : filter === 'aged'
            ? r.aged
            : filter === 'proxy'
              ? r.proxy_name && r.status === 'waiting'
              : r.status === filter)) &&
      [r.name, r.title, r.text, r.phone, r.house, r.reporter?.name, r.tracking_no, r.phone_tail, r.proxy_name]
        .join(' ')
        .includes(q.trim()),
  );
  return (
    <div className="page pw">
      <PageHead
        title={titles[kind]}
        sub={kind === 'board' ? '跨日待取及近七天出库记录 · 入库满 72 小时标记滞留' : '页面打开时每 3 秒刷新'}
      />
      <div className="pw-line">
        <input placeholder="搜索姓名、内容或号码" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="todo">待处理</option>
          <option value="all">全部记录</option>
          {kind === 'board' ? (
            <>
              <option value="aged">滞留件</option>
              <option value="exception">异常件</option>
              <option value="proxy">申请代取</option>
              <option value="picked">已取</option>
              <option value="returned">已退回</option>
            </>
          ) : kind === 'reports' ? (
            <>
              <option value="submitted">待受理</option>
              <option value="processing">处理中</option>
              <option value="done">已办结</option>
            </>
          ) : (
            <option value="rejected">已驳回</option>
          )}
        </select>
        {list?.length ?? 0} 条
      </div>
      {err && <p role="alert">{err}</p>}
      {!rows && !err
        ? '加载中…'
        : list?.length === 0
          ? '暂无匹配记录'
          : list?.map((r) => (
              <RecordCard
                key={[r.id, r.version, r.status].join('-')}
                kind={kind}
                r={r}
                staff={staff ?? []}
                reload={reload}
              />
            ))}
    </div>
  );
}
function History({ id }: { id: number }) {
  const [d, , err] = useLoad(
    () => api<{ events: { id: number; at: string; status_name: string; note: string }[] }>(urls.reports + '/' + id),
    [id],
    true,
  );
  return (
    <div>
      {err}
      {d?.events.map((e) => (
        <p key={e.id}>
          {new Date(e.at).toLocaleString()} · {e.status_name} {e.note}
        </p>
      ))}
    </div>
  );
}
function RecordCard({
  kind,
  r,
  staff,
  reload,
}: {
  kind: Kind;
  r: Row;
  staff: { id: number; name: string }[];
  reload: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');
  const [relation, setRelation] = useState('家属');
  const [code, setCode] = useState('');
  const [tail, setTail] = useState('');
  const send = async (action: string) => {
    setBusy(true);
    try {
      const url =
        kind === 'board'
          ? '/api/parcels/' + r.id + '/handle'
          : urls[kind] +
            '/' +
            r.id +
            (kind === 'reports' ? '/' + (['reply', 'assign'].includes(action) ? 'process' : action) : '');
      await api(url, {
        method: 'POST',
        json: {
          ok: action === 'approve',
          relation,
          version: r.version,
          action,
          note: action === 'assign' ? '' : note,
          assignee_id: action === 'assign' ? Number(person) : undefined,
          code,
          tail,
        },
      });
      setNote('');
      setCode('');
      setTail('');
      reload();
      toast('处理成功');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const button = (a: string, t: string, disabled = false) => (
    <button
      type="button"
      className={'btn ' + (['reject', 'return', 'exception'].includes(a) ? '' : 'primary')}
      disabled={busy || disabled}
      onClick={() => send(a)}
    >
      {t}
    </button>
  );
  const when = r.in_at || r.created_at;
  const active = ['pending', 'accepted', 'processing', 'waiting', 'exception'].includes(r.status);
  return (
    <article className="card">
      <div className="pw-line">
        <strong>
          #{r.id} {r.title || r.category_name || r.carrier || r.name} {r.tracking_no}
        </strong>
        <b>
          {r.status_name || labels[r.status] || r.status} {r.aged ? ' · 滞留' : ''}
        </b>
        {when && new Date(when).toLocaleString()}
      </div>
      {kind === 'houses' && (
        <p>
          {r.house} · {r.phone}
        </p>
      )}
      {kind === 'items' && (
        <p>
          {r.name} · {r.category_name} · ¥{((r.price_fen ?? 0) / 100).toFixed(2)}　{r.description}
        </p>
      )}
      {kind === 'reports' && (
        <>
          <p>
            {r.reporter?.name}　{r.reporter?.phone}　{r.reporter?.house} · {r.where}　负责人{' '}
            {staff.find((s) => s.id === r.assignee_id)?.name || '待分派'}
          </p>
          <p>{r.text}</p>
          <button className="btn" type="button" onClick={() => setOpen(!open)}>
            处理记录
          </button>
          {open && <History id={r.id} />}
        </>
      )}
      {kind === 'board' && (
        <p>
          {r.house || '未匹配房屋'} · 收件尾号 {r.phone_tail}{' '}
          {r.proxy_name && ' · 代取人 ' + r.proxy_name + ' 尾号 ' + r.proxy_tail} {r.note}
        </p>
      )}
      {r.photos?.map((photo) => {
        const src = typeof photo === 'string' ? photo : photo.url;
        return (
          <a key={src} href={src} target="_blank" rel="noreferrer">
            <img alt="提交照片" src={src} />
          </a>
        );
      })}
      {r.review_note && <p>{r.review_note}</p>}
      <div className="pw-line">
        {r.status === 'submitted' && button('accept', '受理')}
        {active && (
          <input
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              kind === 'reports'
                ? '公开回复或办结说明'
                : kind === 'board'
                  ? '处理说明（居民可见）'
                  : '审核意见，驳回必填'
            }
          />
        )}
        {r.status === 'pending' && (
          <>
            {kind === 'houses' && (
              <label>
                新增住户身份（已有台账沿用原身份）
                <select value={relation} onChange={(e) => setRelation(e.target.value)}>
                  {['家属', '业主', '租户'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            )}
            {button('approve', '审核通过')}
            {button('reject', '驳回', !note.trim())}
          </>
        )}
        {kind === 'reports' && active && (
          <>
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">选择处理人</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {button('assign', '分派', !person)}
            {button('reply', '回复', !note.trim())}
            {button('finish', '办结', !note.trim())}
          </>
        )}
        {kind === 'board' && active && (
          <>
            {r.status === 'waiting' ? (
              <>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="核验取件码" />
                <input
                  maxLength={4}
                  value={tail}
                  onChange={(e) => setTail(e.target.value)}
                  placeholder="实际取件人手机尾号"
                />
                {button('pick', '确认出库', !code || tail.length !== 4)}
                {button('exception', '标为异常', !note.trim())}
              </>
            ) : (
              button('resolve', '解除异常', !note.trim())
            )}
            {r.aged && button('follow', '登记催取', !note.trim())}
            {button('return', '退回', !note.trim())}
          </>
        )}
      </div>
    </article>
  );
}
