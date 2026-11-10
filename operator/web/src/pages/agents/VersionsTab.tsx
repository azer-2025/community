import { Eye, FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { AgentDetail, AgentVersion } from '../../api/types';
import { Card, Confirm, Sheet, useAction } from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';

/** 版本：历史版本、发布、一键回滚；看某一版和上一版的差别。 */
export default function VersionsTab({
  agent: a,
  onChanged,
  onTest,
}: {
  agent: AgentDetail;
  onChanged: () => void;
  onTest: () => void;
}) {
  const { me } = useSession();
  const [view, setView] = useState<AgentVersion | null>(null);
  const [pub, setPub] = useState<AgentVersion | null>(null);
  const { run } = useAction();
  const current = a.versions.find((v) => v.current);
  return (
    <Card flush>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>版本</th>
              <th>改了什么</th>
              <th>保存人</th>
              <th>保存时间</th>
              <th>发布时间</th>
              <th className="r">操作</th>
            </tr>
          </thead>
          <tbody>
            {a.versions.map((v) => {
              const older = current && v.number < current.number;
              return (
                <tr key={v.id}>
                  <td className="nowrap">
                    <b className="num">v{v.number}</b> {v.current && <span className="tag solid">生效中</span>}
                    {!v.published_at && !v.current && <span className="tag dim">未发布</span>}
                  </td>
                  <td>{v.note}</td>
                  <td className="nowrap">{v.author?.name ?? '—'}</td>
                  <td className="nowrap muted">{dt(v.created_at)}</td>
                  <td className="nowrap muted">{dt(v.published_at)}</td>
                  <td className="r nowrap">
                    <button className="btn sm ghost" onClick={() => setView(v)}>
                      <Eye size={14} /> 查看
                    </button>
                    {!v.current && me.can_write && a.status !== 'archived' && (
                      <button className="btn sm" onClick={() => setPub(v)}>
                        {older ? '回滚到此版' : '发布'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {view && (
        <Sheet
          title={`v${view.number} · ${view.note}`}
          onClose={() => setView(null)}
          width={720}
          footer={() => (
            <button className="btn" onClick={onTest}>
              <FlaskConical size={15} /> 去测试面板试
            </button>
          )}
        >
          <VersionView v={view} prev={a.versions.find((x) => x.number === view.number - 1)} />
        </Sheet>
      )}
      {pub && (
        <Confirm
          title={current && pub.number < current.number ? `回滚到 v${pub.number}` : `发布 v${pub.number}`}
          text={`当前生效 v${current?.number ?? '-'} → v${pub.number}。${['gray', 'online'].includes(a.status) ? '已投放的小区立即按新版本回答。' : ''}`}
          okText={current && pub.number < current.number ? '回滚' : '发布'}
          onOk={() =>
            run(() => api(`/api/agents/${a.id}/versions/${pub.id}/publish`, { method: 'POST' }), '已生效').then((r) => {
              if (r) onChanged();
              return r;
            })
          }
          onClose={() => setPub(null)}
        />
      )}
    </Card>
  );
}

function VersionView({ v, prev }: { v: AgentVersion; prev?: AgentVersion }) {
  const { meta } = useSession();
  const changed = (k: keyof AgentVersion) => prev && JSON.stringify(prev[k]) !== JSON.stringify(v[k]);
  return (
    <div>
      <p className="muted small">
        {v.author?.name ?? '—'} 保存于 {dt(v.created_at, true)}
        {prev ? `，对比 v${prev.number}` : ''}
      </p>
      <div className="section-title">
        系统提示词
        <Changed on={changed('prompt')} />
      </div>
      <div className="notice-bar pre">{v.prompt || '（空）'}</div>
      {changed('prompt') && prev && (
        <>
          <div className="section-title muted">v{prev.number} 的提示词</div>
          <div className="notice-bar pre" style={{ opacity: 0.7 }}>
            {prev.prompt}
          </div>
        </>
      )}
      <div className="section-title">
        欢迎语
        <Changed on={changed('welcome')} />
      </div>
      <p>{v.welcome || '—'}</p>
      <div className="section-title">
        兜底话术
        <Changed on={changed('fallback')} />
      </div>
      <p>{v.fallback}</p>
      <div className="section-title">
        知识库
        <Changed on={changed('kb_ids')} />
      </div>
      <p>{v.kb_ids.map((k) => meta.kbs.find((x) => x.id === k)?.name).join('、') || '—'}</p>
      <div className="section-title">
        工具
        <Changed on={changed('tools')} />
      </div>
      <p>{v.tools.map((t) => meta.tools[t]?.name).join('、') || '—'}</p>
    </div>
  );
}

function Changed({ on }: { on?: boolean }) {
  return on ? (
    <span className="tag solid" style={{ marginLeft: 6 }}>
      有改动
    </span>
  ) : null;
}
