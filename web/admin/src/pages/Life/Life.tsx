import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { LifeMeta, ProviderBrief, ProviderStatus } from '../../api/life';
import { Badge, Empty, Loading, PageHead, Segmented, useLoad } from '../../components';
import LifeEditor from './LifeEditor';
import './life.css';
import { STATUS_TONE } from './status';

/** 生活服务商（B2-49）：列表；`?id=` 编辑、`?new=1` 新建，都在本页切换，刷新后停在原处。 */
export default function Life() {
  const [params, setParams] = useSearchParams();
  const [meta] = useLoad(() => api<LifeMeta>('/api/life/providers/meta'));
  const [status, setStatus] = useState<ProviderStatus | ''>('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [data, reload, loadError] = useLoad(
    () =>
      api<{ counts: Record<ProviderStatus, number>; items: ProviderBrief[] }>(
        `/api/life/providers?${new URLSearchParams({ status, q: query })}`,
      ),
    [status, query],
  );
  if (!meta) return <Loading />;
  if (params.has('new') || params.has('id'))
    return (
      <LifeEditor
        meta={meta}
        id={Number(params.get('id')) || null}
        onBack={() => {
          setParams({});
          reload();
        }}
      />
    );

  const statuses = Object.keys(meta.status) as ProviderStatus[];
  const all = data ? statuses.reduce((n, s) => n + data.counts[s], 0) : '';
  return (
    <div className="page">
      <PageHead
        title="生活服务商"
        sub="社区合作的上门服务商：保洁、家电维修、搬家、洗衣。录好资料和价目、审核通过后，居民才能在生活助手里看到"
        actions={
          <button className="btn primary" onClick={() => setParams({ new: '1' })}>
            <Plus size={16} />
            新建服务商
          </button>
        }
      />
      <div className="toolbar">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: '' as const, label: `全部 ${all}` },
            ...statuses.map((s) => ({ value: s, label: `${s} ${data?.counts[s] ?? ''}` })),
          ]}
        />
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <Search size={15} />
          <input placeholder="编号 / 名称 / 简称" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>
      <div className="card">
        {loadError ? (
          <Empty>服务商列表没加载出来：{loadError}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>还没有服务商。点「新建服务商」录入第一家</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>编号</th>
                <th>服务商</th>
                <th>服务大类</th>
                <th className="r">价目</th>
                <th className="r">服务人员</th>
                <th>客服电话</th>
                <th>协议到期</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => setParams({ id: String(p.id) })}>
                  <td className="mono-soft nowrap">{p.code}</td>
                  <td>
                    <strong>{p.short_name}</strong>
                    <span className="sub">{p.name}</span>
                  </td>
                  <td>
                    <div className="tags">
                      {p.categories.map((c) => (
                        <Badge key={c} tone="blue">
                          {c}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="r">{p.prices} 行</td>
                  <td className="r">{p.workers} 人</td>
                  <td className="nowrap">{p.service_phone}</td>
                  <td className="nowrap muted">{p.contract_to ?? '—'}</td>
                  <td className="nowrap">
                    <Badge tone={STATUS_TONE[p.status]} dot>
                      {p.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
