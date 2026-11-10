import {
  ArrowRight,
  Bot,
  ClipboardCheck,
  Headset,
  MessageCircle,
  MessageSquareWarning,
  Plus,
  ShieldAlert,
  Upload,
  Users,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Alert, Feedback } from '../api/types';
import { LineChart } from '../components/charts';
import { Bar, Card, Empty, LoadError, Loading, PageHead, press, Stat, useLoad } from '../components/ui';
import { ago, n, pct } from '../format';
import { useSession } from '../session';

interface Day {
  conversations: number;
  users: number;
  answered: number;
  refused: number;
  transferred: number;
  complaints: number;
  success_rate: number;
  transfer_rate: number;
  refuse_rate: number;
  feedback?: number;
}
interface Dash {
  platform_ai_enabled: boolean;
  supply: {
    online: number;
    gray: number;
    testing: number;
    draft: number;
    pending_iteration: number;
    kbs: number;
    docs: number;
    docs_expiring: number;
  };
  today: Day;
  yesterday: Day;
  trend: { day: string; conversations: number; success_rate: number; transfer_rate: number }[];
  by_scene: { name: string; value: number }[];
  top_agents: {
    id: number;
    name: string;
    scene_name: string;
    status_name: string;
    conversations: number;
    success_rate: number;
    complaints: number;
  }[];
  alerts: Alert[];
  open_alerts: number;
  risky_agents: { id: number; name: string; complaints: number; conversations: number }[];
  sensitive: { id: number; name: string; category: string; hits: number }[];
  new_feedback: Feedback[];
  pending_feedback: number;
}

export default function Dashboard() {
  const { me } = useSession();
  const navigate = useNavigate();
  const { data: d, error, reload } = useLoad(() => api<Dash>('/api/dashboard'));
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!d) return <Loading />;
  const rate = (cur: number, prev: number) => {
    const diff = (cur - prev) * 100;
    return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} 个百分点`;
  };
  const hour = new Date().getHours();
  const hello = hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const maxTop = Math.max(1, ...d.top_agents.map((a) => a.conversations));
  const sceneMax = Math.max(1, ...d.by_scene.map((s) => s.value));
  const can = (m: string) => me.modules.includes(m);

  return (
    <div className="page">
      <PageHead
        title="智能体驾驶舱"
        sub={`${hello}，${me.name} · 今天 ${n(d.today.conversations)} 次对话 · ${d.open_alerts} 条告警待处理 · ${d.pending_feedback} 条反馈待分配`}
        actions={
          <>
            {can('agents') && me.can_write && (
              <button className="btn primary" onClick={() => navigate('/agents/new')}>
                <Plus size={16} /> 新建智能体
              </button>
            )}
            {can('kb') && me.can_write && (
              <button className="btn" onClick={() => navigate('/kb/docs?upload=1')}>
                <Upload size={15} /> 上传知识库
              </button>
            )}
            {can('risk') && (
              <button className="btn" onClick={() => navigate('/risk/reviews')}>
                <ClipboardCheck size={15} /> 进入巡检
              </button>
            )}
            {can('feedback') && (
              <button className="btn" onClick={() => navigate('/feedback/list?status=pending')}>
                <MessageSquareWarning size={15} /> 待处理反馈
              </button>
            )}
          </>
        }
      />
      {!d.platform_ai_enabled && (
        <div className="notice-bar danger" style={{ marginBottom: 16 }}>
          <ShieldAlert size={16} />
          全平台 AI 已紧急关停，居民端只显示兜底话术。到「应急管理」恢复。
        </div>
      )}

      <div className="grid g4">
        <Stat
          label="今日对话"
          value={n(d.today.conversations)}
          unit="次"
          icon={<MessageCircle size={20} />}
          foot={
            <>
              昨日全天 <b>{n(d.yesterday.conversations)}</b>
            </>
          }
        />
        <Stat
          label="访问用户"
          value={n(d.today.users)}
          unit="人"
          icon={<Users size={20} />}
          foot={
            <>
              昨日全天 <b>{n(d.yesterday.users)}</b>
            </>
          }
        />
        <Stat
          label="问答成功率"
          value={pct(d.today.success_rate)}
          icon={<Bot size={20} />}
          foot={
            <>
              较昨日 <b>{rate(d.today.success_rate, d.yesterday.success_rate)}</b>
            </>
          }
        />
        <Stat
          label="人工转接占比"
          value={pct(d.today.transfer_rate)}
          icon={<Headset size={20} />}
          foot={
            <>
              较昨日 <b>{rate(d.today.transfer_rate, d.yesterday.transfer_rate)}</b> · 今日投诉{' '}
              <b>{d.today.complaints}</b>
            </>
          }
        />
      </div>

      <div className="grid g-2-1 mt">
        <Card
          title="近 14 天对话量"
          extra={
            <div className="legend">
              <span>
                <i />
                对话量
              </span>
              <span>
                <i className="dash" />
                人工转接率
              </span>
            </div>
          }
        >
          <LineChart
            data={d.trend.map((t) => ({ ...t, label: t.day.slice(5) }))}
            x="label"
            series={[
              { key: 'conversations', label: '对话量' },
              { key: 'transfer_rate', label: '人工转接率', dash: true, right: true },
            ]}
            height={250}
          />
        </Card>
        <Card title="供给概览" flush>
          <div className="card-body" style={{ paddingTop: 8 }}>
            <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
              <strong className="stat-value" style={{ marginTop: 0 }}>
                {d.supply.online}
              </strong>
              <span className="muted">个智能体在线</span>
            </div>
            <div className="hbars" style={{ marginTop: 16 }}>
              {[
                ['灰度中', d.supply.gray],
                ['测试中', d.supply.testing],
                ['草稿', d.supply.draft],
                ['待迭代', d.supply.pending_iteration],
              ].map(([k, v]) => (
                <div className="hbar" key={k}>
                  <span>{k}</span>
                  <Bar value={Number(v)} max={Math.max(d.supply.online, 4)} />
                  <b>{v}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="mini-stats">
            <div>
              <span>知识库</span>
              <strong>{d.supply.kbs}</strong>
            </div>
            <div>
              <span>文档</span>
              <strong>{d.supply.docs}</strong>
            </div>
            <div>
              <span>过期 / 将过期</span>
              <strong className={d.supply.docs_expiring ? 'danger-text' : ''}>{d.supply.docs_expiring}</strong>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid g-1-2 mt">
        <Card
          title="风险告警"
          hint={`${d.open_alerts} 条待处理`}
          extra={
            <Link to="/risk/alerts" className="btn sm ghost">
              全部 <ArrowRight size={14} />
            </Link>
          }
          flush
        >
          {d.alerts.length === 0 ? (
            <Empty>没有待处理的告警</Empty>
          ) : (
            <ul className="list">
              {d.alerts.map((a) => (
                <li key={a.id} className="clickable" {...press(() => navigate('/risk/alerts'))}>
                  <span className={`tag ${a.level === 'high' ? 'danger' : a.level === 'medium' ? 'soft' : ''}`}>
                    {a.level_name}
                  </span>
                  <div className="li-main">
                    <div className="li-title">{a.title}</div>
                    <div className="li-sub">
                      {a.kind_name} · {ago(a.created_at)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title="智能体使用 TOP"
          hint="近 7 天"
          extra={
            <Link to="/reports" className="btn sm ghost">
              报表 <ArrowRight size={14} />
            </Link>
          }
          flush
        >
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>智能体</th>
                  <th>对话量</th>
                  <th className="r">成功率</th>
                  <th className="r">投诉</th>
                </tr>
              </thead>
              <tbody>
                {d.top_agents.map((a) => (
                  <tr key={a.id} className="clickable" onClick={() => navigate(`/agents/${a.id}`)}>
                    <td>
                      <span className="cell-title">{a.name}</span>
                      <span className="cell-sub">
                        {a.scene_name} · {a.status_name}
                      </span>
                    </td>
                    <td>
                      <div className="bar-cell">
                        <Bar value={a.conversations} max={maxTop} />
                        <span className="num" style={{ minWidth: 44, textAlign: 'right' }}>
                          {n(a.conversations)}
                        </span>
                      </div>
                    </td>
                    <td className="r num">{pct(a.success_rate)}</td>
                    <td className={`r num${a.complaints >= 5 ? ' danger-text' : ''}`}>{a.complaints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <div className="grid g3 mt">
        <Card title="场景分布" hint="近 7 天对话">
          <div className="hbars">
            {d.by_scene.map((s) => (
              <div className="hbar" key={s.name}>
                <span>{s.name}</span>
                <Bar value={s.value} max={sceneMax} />
                <b>{n(s.value)}</b>
              </div>
            ))}
          </div>
        </Card>
        <Card title="高频敏感命中" hint="近 7 天" flush>
          {d.sensitive.length === 0 ? (
            <Empty>近 7 天没有命中</Empty>
          ) : (
            <ul className="list">
              {d.sensitive.map((s, i) => (
                <li key={s.id}>
                  <span className="num muted" style={{ width: 16 }}>
                    {i + 1}
                  </span>
                  <div className="li-main">
                    <div className="li-title">{s.name}</div>
                    <div className="li-sub">{s.category}</div>
                  </div>
                  <b className="num">{s.hits}</b>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title="新反馈"
          hint={`${d.pending_feedback} 条待分配`}
          extra={
            <Link to="/feedback/list" className="btn sm ghost">
              全部 <ArrowRight size={14} />
            </Link>
          }
          flush
        >
          {d.new_feedback.length === 0 ? (
            <Empty>没有待分配的反馈</Empty>
          ) : (
            <ul className="list">
              {d.new_feedback.map((f) => (
                <li key={f.id} className="clickable" {...press(() => navigate(`/feedback/list?id=${f.id}`))}>
                  <div className="li-main">
                    <div className="li-title">{f.content}</div>
                    <div className="li-sub">
                      {f.tag_name} · {f.agent?.name ?? '未关联'} · {ago(f.created_at)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {d.risky_agents.length > 0 && (
        <p className="muted small" style={{ marginTop: 12 }}>
          近 7 天投诉较多：
          {d.risky_agents.map((a, i) => (
            <span key={a.id}>
              {i > 0 && '、'}
              <Link className="link" to={`/agents/${a.id}`}>
                {a.name}
              </Link>
              （{a.complaints} 条，占对话 {pct(a.complaints / Math.max(1, a.conversations), 2)}）
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
