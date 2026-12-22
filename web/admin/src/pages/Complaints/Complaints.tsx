import {
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  House,
  Inbox,
  MapPin,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  UserRound,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  type Complaint,
  type ComplaintList,
  type ComplaintStatus,
  getComplaint,
  getComplaints,
  updateComplaint,
} from '../../api/complaints';
import {
  Badge,
  Empty,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  type Tone,
  useLoad,
  useToast,
} from '../../components';
import { ago, fmtTime } from '../../format';
import './complaints.css';

const TONE: Record<ComplaintStatus, Tone> = {
  submitted: 'blue',
  processing: 'orange',
  replied: 'green',
  closed: 'gray',
};

type Scope = 'active' | 'submitted' | 'processing' | 'replied' | 'closed' | 'all';

import { api } from '../../api/client';
import { Board } from '../../components/PropertyBoard';
export default function Complaints() {
  const [old, show] = useState(false);
  return (
    <>
      <div className="pw-line">
        <button className={'btn ' + (!old ? 'primary' : '')} onClick={() => show(false)}>
          居民报事与举报
        </button>
        <button className={'btn ' + (old ? 'primary' : '')} onClick={() => show(true)}>
          其他投诉记录
        </button>
      </div>
      {old ? <Legacy /> : <Board kind="reports" />}
    </>
  );
}
function Legacy() {
  const [scope, setScope] = useState<Scope>('active');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [data, reload, error] = useLoad(() => getComplaints(), [], true);

  const items = useMemo(() => {
    const rows = data?.items ?? [];
    const active =
      scope === 'active'
        ? rows.filter((item) => item.status !== 'closed')
        : scope === 'all'
          ? rows
          : rows.filter((item) => item.status === scope);
    const term = query.trim().toLowerCase();
    if (!term) return active;
    return active.filter((item) =>
      [item.no, item.title, item.resident, item.house, item.category_name, item.content].some((value) =>
        value.toLowerCase().includes(term),
      ),
    );
  }, [data, query, scope]);

  const counts = useMemo(() => {
    const rows = data?.items ?? [];
    return {
      active: rows.filter((item) => item.status !== 'closed').length,
      submitted: rows.filter((item) => item.status === 'submitted').length,
      processing: rows.filter((item) => item.status === 'processing').length,
      replied: rows.filter((item) => item.status === 'replied').length,
    };
  }, [data]);

  return (
    <div className="page cmp-page">
      <PageHead
        title="投诉建议"
        sub="居民提交后会实时进入这里；每次处理都会记录时间线，并把进展通知居民"
        actions={
          <button className="btn" onClick={reload}>
            <RefreshCw size={15} />
            刷新
          </button>
        }
      />

      <div className="toolbar">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'active', label: `待处理 ${counts.active}` },
            { value: 'processing', label: `处理中 ${counts.processing}` },
            { value: 'replied', label: `已回复 ${counts.replied}` },
            { value: 'closed', label: '已完成' },
            { value: 'all', label: '全部' },
          ]}
        />
        <form
          className="search cmp-search"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(q.trim());
          }}
        >
          <Search size={15} />
          <input
            aria-label="搜索投诉建议"
            placeholder="编号 / 标题 / 居民 / 房号"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
        </form>
      </div>

      <section className="cmp-summary" aria-label="投诉建议概况">
        <div>
          <span className="cmp-summary-icon blue">
            <Inbox size={18} />
          </span>
          <span>
            <small>待处理</small>
            <b>{counts.active}</b>
          </span>
        </div>
        <div>
          <span className="cmp-summary-icon orange">
            <Clock3 size={18} />
          </span>
          <span>
            <small>处理中</small>
            <b>{counts.processing}</b>
          </span>
        </div>
        <div>
          <span className="cmp-summary-icon green">
            <MessageSquareText size={18} />
          </span>
          <span>
            <small>等待确认</small>
            <b>{counts.replied}</b>
          </span>
        </div>
      </section>

      <section className="card cmp-board">
        {error ? (
          <div className="cmp-state">{error}</div>
        ) : !data ? (
          <Loading />
        ) : items.length === 0 ? (
          <Empty>{query ? '没有匹配的投诉建议' : '这个状态下没有投诉建议'}</Empty>
        ) : (
          <>
            <header className="cmp-board-head">
              <span>事项</span>
              <span>居民与房屋</span>
              <span>状态</span>
              <span>最近更新</span>
              <span />
            </header>
            <div className="cmp-list">
              {items.map((item) => (
                <button key={item.id} className="cmp-row" onClick={() => setOpenId(item.id)}>
                  <span className="cmp-main">
                    <span className={`cmp-kind ${item.kind}`}>{item.kind === 'complaint' ? '投诉' : '建议'}</span>
                    <span>
                      <b>{item.title}</b>
                      <small>
                        <span className="mono">{item.no}</span>
                        <i />
                        {item.category_name}
                      </small>
                    </span>
                  </span>
                  <span className="cmp-person">
                    <b>{item.resident}</b>
                    <small>{item.house}</small>
                  </span>
                  <span>
                    <Badge tone={TONE[item.status]} dot>
                      {item.status_name}
                    </Badge>
                  </span>
                  <span className="cmp-time">
                    <b>{ago(item.updated_at)}</b>
                    <small>{fmtTime(item.updated_at)}</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <Presence>
        {openId && (
          <ComplaintDetail
            id={openId}
            onClose={() => setOpenId(null)}
            onChanged={() => {
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function ComplaintDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [detail, setDetail] = useState<Complaint | null>(null);
  const [meta, setMeta] = useState<ComplaintList | null>(null);
  const [target, setTarget] = useState<ComplaintStatus | ''>('');
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');
  const [staff] = useLoad(() => api<{ id: number; name: string; role: string }[]>('/api/gov/staff/handlers'), []);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [item, rules] = await Promise.all([getComplaint(id), getComplaints()]);
    setDetail(item);
    setMeta(rules);
    setTarget(rules.transitions[item.status][0] ?? '');
  };

  useLoad(load, [id]);

  const submit = async () => {
    if (!detail || !target) return;
    if ((target === 'replied' || target === 'closed') && !note.trim()) {
      toast(target === 'closed' ? '办结前请填写处理说明' : '回复居民前请填写回复内容', 'err');
      return;
    }
    setBusy(true);
    try {
      const next = await updateComplaint(
        id,
        target,
        note.trim(),
        target === 'processing' && person ? Number(person) : undefined,
      );
      setDetail(next);
      setTarget(meta?.transitions[next.status][0] ?? '');
      setNote('');
      onChanged();
      toast('处理结果已保存，居民端会收到通知');
    } catch (failure) {
      toast((failure as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={detail ? detail.title : '投诉建议详情'}
      onClose={onClose}
      width={720}
      footer={
        detail && target ? (
          <>
            <span className="cmp-footer-note">
              {target === 'processing' ? '居民会收到一张处理中的进度通知' : '说明会同步到居民端处理进度'}
            </span>
            <button className="btn" onClick={onClose}>
              关闭
            </button>
            <button className="btn primary" disabled={busy} onClick={submit}>
              {busy ? <span className="spinner" /> : <Send size={15} />}
              {target === 'processing' ? '开始处理' : target === 'replied' ? '回复居民' : '标记完成'}
            </button>
          </>
        ) : (
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        )
      }
    >
      {!detail || !meta ? (
        <Loading />
      ) : (
        <div className="cmp-detail">
          <header className="cmp-detail-head">
            <span className={`cmp-kind ${detail.kind}`}>{detail.kind_name}</span>
            <span className="mono">{detail.no}</span>
            <Badge tone={TONE[detail.status]} dot>
              {detail.status_name}
            </Badge>
          </header>

          <div className="cmp-facts">
            <div>
              <span>
                <House size={14} /> 房屋
              </span>
              <b>{detail.house}</b>
            </div>
            <div>
              <span>
                <UserRound size={14} /> 居民
              </span>
              <b>
                {detail.resident} <small>{detail.resident_phone}</small>
              </b>
            </div>
            <div>
              <span>
                <MapPin size={14} /> 类别
              </span>
              <b>{detail.category_name}</b>
            </div>
            <div>
              <span>
                <Clock3 size={14} /> 提交时间
              </span>
              <b>{fmtTime(detail.created_at, true)}</b>
            </div>
          </div>

          <section className="cmp-copy">
            <h4>反映内容</h4>
            <p>{detail.content}</p>
          </section>

          {detail.assignee_id && <p>负责人 {staff?.find((s) => s.id === detail.assignee_id)?.name}</p>}
          {detail.reply && (
            <section className="cmp-reply">
              <header>
                <MessageSquareText size={16} />
                <b>最近回复</b>
                {detail.replied_at && <small>{fmtTime(detail.replied_at)}</small>}
              </header>
              <p>{detail.reply}</p>
              {detail.reply_by && <small>由 {detail.reply_by} 处理</small>}
            </section>
          )}

          <section className="cmp-timeline">
            <h4>处理进度</h4>
            {(detail.events ?? []).map((event, index, all) => (
              <div className="cmp-event" key={event.id}>
                <span className={`cmp-event-dot${index === all.length - 1 ? ' now' : ''}`}>
                  {index === all.length - 1 ? <Check size={10} /> : null}
                </span>
                <div>
                  <b>{event.status_name}</b>
                  <small>
                    {event.actor} · {fmtTime(event.created_at)}
                  </small>
                  {event.note && <p>{event.note}</p>}
                </div>
              </div>
            ))}
          </section>

          {meta.transitions[detail.status].length > 0 && (
            <section className="cmp-handle">
              <div className="cmp-handle-title">
                <span>
                  <ArrowRight size={16} /> 下一步处理
                </span>
                <small>保存后不可撤销这一条处理记录</small>
              </div>
              <Segmented
                value={target}
                onChange={setTarget}
                options={meta.transitions[detail.status].map((status) => ({
                  value: status,
                  label: meta.statuses[status],
                }))}
              />
              {target === 'processing' && (
                <select value={person} onChange={(e) => setPerson(e.target.value)}>
                  <option value="">受理并选择分派人（选填）</option>
                  {staff
                    ?.filter((s) => s.role !== 'grid')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              )}
              <label className="cmp-note">
                <span>{target === 'processing' ? '备注（选填）' : target === 'replied' ? '回复内容' : '办结说明'}</span>
                <textarea
                  className="input"
                  rows={3}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={
                    target === 'processing'
                      ? '如：已联系保洁，预计今天下午到场'
                      : target === 'replied'
                        ? '说明已经采取的措施和结果，居民会看到这段内容'
                        : '说明最终处理结果，居民会看到这条办结记录'
                  }
                />
              </label>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}
