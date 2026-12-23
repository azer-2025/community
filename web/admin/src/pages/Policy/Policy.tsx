import { BookOpenCheck, Link2, Plus, Search, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { PolicyMeta, PolicyPage, PolicyStatus } from '../../api/policy';
import { Badge, Empty, Loading, PageHead, Pager, Segmented, useLoad, useToast } from '../../components';
import PolicyEditor from './PolicyEditor';
import PolicyImport from './PolicyImport';
import PolicyLinks from './PolicyLinks';
import './policy.css';
import { STATUS_TONE } from './status';

const PAGE_SIZE = 30;

/**
 * 政策库（B2-38～B2-41）：列表；`?id=` 编辑、`?new=1` 新建、`?import=1` 导入、`?links=1` 原文链接巡检（B3-48），
 * 都在本页切换，刷新后停在原处。
 */
export default function Policy() {
  const [params, setParams] = useSearchParams();
  const [meta] = useLoad(() => api<PolicyMeta>('/api/policies/meta'));
  const [audience, setAudience] = useState('');
  const [status, setStatus] = useState<PolicyStatus | ''>('');
  const [topic, setTopic] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, reload, loadError] = useLoad(
    () =>
      api<PolicyPage>(
        `/api/policies?${new URLSearchParams({ audience, status, topic, q: query, page: String(page), size: String(PAGE_SIZE) })}`,
      ),
    [audience, status, topic, query, page],
  );
  const back = () => {
    setParams({});
    reload();
  };

  if (!meta) return <Loading />;
  if (params.has('import')) return <PolicyImport onBack={back} onImported={reload} />;
  if (params.has('links')) return <PolicyLinks onBack={back} onOpen={(id) => setParams({ id: String(id) })} />;
  if (params.has('new') || params.has('id'))
    return <PolicyEditor meta={meta} id={Number(params.get('id')) || null} onBack={back} />;

  const topics = audience ? meta.topics[audience] : [...new Set(Object.values(meta.topics).flat())];
  const statuses = Object.keys(meta.status_flow) as PolicyStatus[];
  return (
    <div className="page pol-page">
      <PageHead
        title="政策库"
        sub="惠民政策和企业政策：录入、核对后上架；只有上架的政策在居民端显示、写进知识库"
        actions={
          <>
            <KnowledgeButton published={data?.counts.上架} />
            <button className="btn" onClick={() => setParams({ links: '1' })}>
              <Link2 size={15} />
              链接巡检
            </button>
            <button className="btn" onClick={() => setParams({ import: '1' })}>
              <Upload size={15} />
              导入 Excel
            </button>
            <button className="btn primary" onClick={() => setParams({ new: '1' })}>
              <Plus size={16} />
              新建政策
            </button>
          </>
        }
      />
      <div className="toolbar">
        <Segmented
          value={audience}
          onChange={(v) => {
            setAudience(v);
            setTopic('');
            setPage(1);
          }}
          options={[{ value: '', label: '全部' }, ...meta.audiences.map((a) => ({ value: a, label: `${a}政策` }))]}
        />
        <select
          className="input sm"
          value={topic}
          onChange={(e) => {
            setTopic(e.target.value);
            setPage(1);
          }}
        >
          <option value="">全部主题</option>
          {topics.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            setPage(1);
          }}
        >
          <Search size={15} />
          <input placeholder="编号 / 名称 / 一句话" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>
      <div className="pol-status">
        <Segmented
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: '' as const, label: `全部 ${data ? statuses.reduce((n, s) => n + data.counts[s], 0) : ''}` },
            ...statuses.map((s) => ({ value: s, label: `${s} ${data?.counts[s] ?? ''}` })),
          ]}
        />
      </div>
      <div className="card">
        {loadError ? (
          <Empty>政策列表没加载出来：{loadError}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>没有符合条件的政策。可以新建，或用「导入 Excel」导入整理好的政策表</Empty>
        ) : (
          <>
            <table className="table pol-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>政策</th>
                  <th>主题</th>
                  <th>区域</th>
                  <th className="r">金额</th>
                  <th>条件 · 材料 · 渠道</th>
                  <th>失效日期</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => setParams({ id: String(p.id) })}>
                    <td className="mono-soft nowrap">{p.code}</td>
                    <td className="pol-name">
                      <strong>{p.name}</strong>
                      <span className="sub">{p.summary}</span>
                    </td>
                    <td className="nowrap">
                      {p.topic}
                      <span className="sub">{p.audience}</span>
                    </td>
                    <td className="nowrap muted">{p.region}</td>
                    <td className="r nowrap">
                      {p.amount != null ? `${p.amount.toLocaleString()} 元` : <span className="muted">—</span>}
                      {p.payout && <span className="sub">{p.payout}</span>}
                    </td>
                    <td className="nowrap pol-counts">
                      <span className={p.conditions ? '' : 'muted'}>{p.conditions}</span> ·{' '}
                      <span className={p.materials ? '' : 'muted'}>{p.materials}</span> ·{' '}
                      <span className={p.channels ? '' : 'red'} title={p.channels ? '' : '没有办理渠道，不能上架'}>
                        {p.channels}
                      </span>
                    </td>
                    <td className={`nowrap${p.expired ? ' red' : ' muted'}`}>
                      {p.effective_to ?? '长期'}
                      {p.expired && <span className="sub red">已过期</span>}
                    </td>
                    <td className="nowrap">
                      <Badge tone={STATUS_TONE[p.status]} dot>
                        {p.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} size={data.size} total={data.total} unit="条" onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

/** 把上架的政策整库写进知识库 policy（B2-40），要服务器配好百炼密钥。 */
function KnowledgeButton({ published }: { published: number | undefined }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sync = async () => {
    setBusy(true);
    try {
      const r = await api<{ count: number }>('/api/policies/knowledge', { method: 'POST' });
      toast(`已把 ${r.count} 条上架政策写进知识库`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      className="btn"
      onClick={sync}
      disabled={busy}
      title="把上架的政策整库写进知识库，政策助手按它回答；下架的会一并清掉"
    >
      <BookOpenCheck size={15} />
      {busy ? '正在写入…' : `写入知识库${published != null ? `（${published} 条上架）` : ''}`}
    </button>
  );
}
