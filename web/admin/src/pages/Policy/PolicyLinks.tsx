import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { LinkReport } from '../../api/policy';
import { Badge, Empty, Loading, PageHead, Stat, type Tone, useLoad, useToast } from '../../components';

const TONE: Record<LinkReport['items'][number]['result'], Tone> = {
  链接失效: 'red',
  无法自动检查: 'orange',
  还没查: 'gray',
  正常: 'green',
};

/**
 * 原文链接巡检报告（B3-48）：每条上架政策最近一次的结果，失效的在前。每天 4:20 自动跑，每条 7 天查一次；
 * 失效不自动下架，连续 2 次失效的标「请人工确认」。
 */
export default function PolicyLinks({ onBack, onOpen }: { onBack: () => void; onOpen: (id: number) => void }) {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => api<LinkReport>('/api/policies/links/report'));
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      const r = await api<{ checked: number }>('/api/policies/links/check', { method: 'POST' });
      toast(r.checked ? `查了 ${r.checked} 条政策的原文链接` : `都在 ${data?.every_days ?? 7} 天内查过了，不用重查`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page pol-page">
      <PageHead
        title="原文链接巡检"
        sub="上架政策的原文链接每 7 天自动查一次；打不开的不会自动下架，请对照原文确认后在政策里改链接或下架"
        actions={
          <>
            <button className="btn" onClick={onBack}>
              <ArrowLeft size={15} />
              返回政策库
            </button>
            <button className="btn primary" onClick={check} disabled={busy}>
              <RefreshCw size={15} />
              {busy ? '正在检查…' : '现在检查'}
            </button>
          </>
        }
      />
      {error ? (
        <Empty>巡检报告没加载出来：{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <div className="pol-link-stats">
            <Stat label="链接失效" value={data.counts.链接失效} unit="条" tone="red" />
            <Stat label="无法自动检查" value={data.counts.无法自动检查} unit="条" foot="网站不让脚本访问，人工打开看" />
            <Stat label="正常" value={data.counts.正常} unit="条" tone="green" />
            <Stat label="还没查" value={data.counts.还没查} unit="条" />
          </div>
          <div className="card">
            {data.items.length === 0 ? (
              <Empty>还没有上架的政策</Empty>
            ) : (
              <table className="table pol-table pol-links">
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>政策</th>
                    <th>结果</th>
                    <th>说明</th>
                    <th>最近检查</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((i) => (
                    <tr key={i.id} className="clickable" onClick={() => onOpen(i.id)}>
                      <td className="mono-soft nowrap">{i.code}</td>
                      <td className="pol-name">
                        <strong>{i.name}</strong>
                        <a
                          className="sub pol-url"
                          href={i.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {i.url}
                        </a>
                      </td>
                      <td className="nowrap">
                        <Badge tone={TONE[i.result]} dot>
                          {i.result}
                        </Badge>
                        {i.confirm && <span className="sub red">连续 {i.fail_streak} 次失效，请人工确认</span>}
                      </td>
                      <td className="muted">{i.detail || (i.http_status ? `HTTP ${i.http_status}` : '—')}</td>
                      <td className="nowrap muted">
                        {i.checked_at ? new Date(i.checked_at).toLocaleString('zh-CN', { hour12: false }) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
