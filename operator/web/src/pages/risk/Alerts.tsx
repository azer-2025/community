import { Bot, PowerOff, Radar } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { Alert } from '../../api/types';
import { Card, Confirm, Empty, LoadError, Loading, PageHead, Seg, useAction, useLoad } from '../../components/ui';
import { ago, dt } from '../../format';
import { useSession } from '../../session';

/** 风险告警：集中投诉、相同问题、高频答错、敏感拦截、知识库过期。能直接打开智能体或临时下线。 */
export default function Alerts() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState('active');
  const { data, error, reload } = useLoad(() => api<Alert[]>(`/api/risk/alerts?status=${status}`), [status]);
  const [close, setClose] = useState<Alert | null>(null);
  const [kill, setKill] = useState<Alert | null>(null);
  const { run } = useAction();
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const canAct = me.can_write;
  return (
    <div className="page">
      <PageHead
        title="风险告警"
        sub="短时间集中投诉、大量相同问题、AI 高频答错、高频敏感拦截，第一时间处理"
        actions={
          canAct && (
            <button
              className="btn"
              onClick={() =>
                run(() => api<{ new: number }>('/api/risk/detect', { method: 'POST' })).then((r) => r && reload())
              }
            >
              <Radar size={15} /> 立即检测
            </button>
          )
        }
      />
      <div className="row" style={{ marginBottom: 14 }}>
        <Seg
          value={status}
          onChange={setStatus}
          items={[
            { value: 'active', label: '待处理' },
            { value: 'closed', label: '已关闭' },
            { value: '', label: '全部' },
          ]}
        />
      </div>
      {data.length === 0 ? (
        <Card>
          <Empty>没有告警</Empty>
        </Card>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {data.map((a) => (
            <Card key={a.id}>
              <div className="row wrap" style={{ alignItems: 'flex-start' }}>
                <span className={`tag ${a.level === 'high' ? 'danger' : a.level === 'medium' ? 'soft' : ''}`}>
                  {a.level_name}风险
                </span>
                <div className="grow" style={{ minWidth: 240 }}>
                  <div className="row wrap">
                    <b style={{ fontSize: 15 }}>{a.title}</b>
                    <span className="tag dim">{a.kind_name}</span>
                    <span className={`tag ${a.status === 'open' ? 'solid' : ''}`}>{a.status_name}</span>
                  </div>
                  <p className="sub" style={{ marginTop: 6 }}>
                    {a.detail}
                  </p>
                  <p className="muted small" style={{ marginTop: 4 }}>
                    {dt(a.created_at)}（{ago(a.created_at)}）{a.community && ` · ${a.community.name}`}
                    {a.handle_note && ` · 处理：${a.handle_note}`}
                  </p>
                </div>
                <div className="row wrap">
                  {a.agent && (
                    <button className="btn sm" onClick={() => navigate(`/agents/${a.agent?.id}`)}>
                      <Bot size={14} /> 打开智能体
                    </button>
                  )}
                  {canAct && a.agent?.enabled && a.status !== 'closed' && me.modules.includes('emergency') && (
                    <button className="btn sm danger" onClick={() => setKill(a)}>
                      <PowerOff size={14} /> 临时下线
                    </button>
                  )}
                  {canAct && a.agent && !a.agent.enabled && <span className="tag danger">智能体已关停</span>}
                  {canAct && a.status === 'open' && (
                    <button
                      className="btn sm"
                      onClick={() =>
                        run(
                          () => api(`/api/risk/alerts/${a.id}`, { method: 'POST', json: { status: 'ack' } }),
                          '已标记处理中',
                        ).then((r) => r && reload())
                      }
                    >
                      认领处理
                    </button>
                  )}
                  {canAct && a.status !== 'closed' && (
                    <button className="btn sm primary" onClick={() => setClose(a)}>
                      关闭
                    </button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {close && (
        <Confirm
          title="关闭告警"
          text={close.title}
          okText="关闭告警"
          need="处理结果"
          onOk={(note) =>
            run(
              () => api(`/api/risk/alerts/${close.id}`, { method: 'POST', json: { status: 'closed', note } }),
              '已关闭',
            ).then((r) => {
              if (r) reload();
              return r;
            })
          }
          onClose={() => setClose(null)}
        />
      )}
      {kill?.agent && (
        <Confirm
          title={`临时下线：${kill.agent.name}`}
          text="所有小区立即不可用，居民看到兜底话术、引导到人工渠道。处理完到智能体详情里恢复。"
          okText="立即下线"
          danger
          need="原因"
          onOk={(reason) =>
            run(
              () =>
                api(`/api/agents/${kill.agent?.id}/toggle`, {
                  method: 'POST',
                  json: { enabled: false, reason: `${reason}（告警 #${kill.id}）` },
                }),
              '已下线',
            ).then((r) => {
              if (r) reload();
              return r;
            })
          }
          onClose={() => setKill(null)}
        />
      )}
    </div>
  );
}
