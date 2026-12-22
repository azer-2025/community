import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Alert } from '../../api/alerts';
import { api } from '../../api/client';
import type { Ticket } from '../../api/tickets';
import { Badge, Card, Empty, Loading, PageHead, Stat, useLoad } from '../../components';
import { ago, dueText } from '../../format';
import { useSession } from '../../session';
import { UrgencyBadge } from '../Tickets/Tickets';
import './dashboard.css';

interface Dash {
  open_tickets: number;
  overdue: number;
  pending_assign: number;
  week_tickets: number;
  ai_ratio: number;
  avg_hours: number | null;
  avg_rating: number | null;
  houses: number;
  activated_houses: number;
  waiting_handoffs: number;
  calls_today: number;
  daily: { date: string; ai: number; other: number }[];
  by_category: { name: string; count: number }[];
  alerts: Alert[];
  urgent_tickets: Ticket[];
}

export default function Dashboard() {
  const { me, meta } = useSession();
  const [d] = useLoad(() => api<Dash>('/api/dashboard'), [], true);
  if (!d) return <Loading />;
  const max = Math.max(1, ...d.daily.map((x) => x.ai + x.other));
  const catMax = Math.max(1, ...d.by_category.map((c) => c.count));
  const hour = new Date().getHours();
  const greet = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';

  return (
    <div className="page">
      <PageHead title={`${greet}，${me.name}`} sub={`1 栋试点 · ${d.houses} 户 · 今天智能体调用 ${d.calls_today} 次`} />

      <div className="stats">
        <Stat
          label="未完成工单"
          value={d.open_tickets}
          foot={
            <>
              <b className={d.overdue ? 'red' : ''}>{d.overdue} 张超时</b> · {d.pending_assign} 张待派单
            </>
          }
        />
        <Stat
          label="近 7 天报修"
          value={d.week_tickets}
          unit="单"
          foot={`AI 建单占比 ${Math.round(d.ai_ratio * 100)}%`}
        />
        <Stat
          label="平均处理时长"
          value={d.avg_hours ?? '—'}
          unit={d.avg_hours !== null ? '小时' : ''}
          foot={`居民评分 ${d.avg_rating ?? '—'}`}
        />
        <Stat
          label="已激活住户"
          value={d.activated_houses}
          unit={`/ ${d.houses}`}
          foot={
            <span className="meter">
              <i style={{ width: `${(d.activated_houses / d.houses) * 100}%` }} />
            </span>
          }
        />
      </div>

      <div className="grid-2-1">
        <Card
          title="近 7 天报修量"
          extra={
            <span className="legend">
              <i className="lg-ai" />
              AI 建单
              <i className="lg-other" />
              人工 / 呼救
            </span>
          }
        >
          <div className="bars">
            {d.daily.map((x) => (
              <div className="bar-col" key={x.date}>
                <div className="bar-track">
                  <div className="bar" style={{ height: `${((x.ai + x.other) / max) * 100}%` }}>
                    <span className="bar-num">{x.ai + x.other}</span>
                    <div className="bar-stack">
                      <i className="b-other" style={{ flexGrow: x.other }} />
                      <i className="b-ai" style={{ flexGrow: x.ai }} />
                    </div>
                  </div>
                </div>
                <span className="bar-label">{x.date}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="报修分类（7 天）">
          <div className="hbars">
            {d.by_category
              .filter((c) => c.count)
              .sort((a, b) => b.count - a.count)
              .map((c) => (
                <div className="hbar" key={c.name}>
                  <span>{c.name}</span>
                  <div>
                    <i style={{ width: `${(c.count / catMax) * 100}%` }} />
                  </div>
                  <b>{c.count}</b>
                </div>
              ))}
          </div>
        </Card>
      </div>

      <div className="grid-2">
        <Card
          title="最紧迫的工单"
          extra={
            <Link className="link" to="/tickets">
              工单看板 <ChevronRight size={14} />
            </Link>
          }
          pad={false}
        >
          {d.urgent_tickets.length ? (
            <ul className="list">
              {d.urgent_tickets.map((t) => (
                <li key={t.id}>
                  <UrgencyBadge u={t.urgency} />
                  <div className="list-main">
                    <strong>{t.title}</strong>
                    <span>
                      {t.house} · {meta.ticket_status[t.status]}
                      {t.worker ? ` · ${t.worker}` : ''}
                    </span>
                  </div>
                  <span className={`due ${t.overdue ? 'over' : t.due_soon ? 'soon' : ''}`}>{dueText(t.due_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>没有未完成的工单</Empty>
          )}
        </Card>
        <Card
          title="银发守护"
          extra={
            <Link className="link" to="/alerts">
              值班告警 <ChevronRight size={14} />
            </Link>
          }
          pad={false}
        >
          {d.alerts.length ? (
            <ul className="list">
              {d.alerts.map((a) => (
                <li key={a.id}>
                  <Badge tone={a.kind === 'sos' ? 'red' : 'orange'} dot>
                    {meta.alert_kind[a.kind]}
                  </Badge>
                  <div className="list-main">
                    <strong>
                      {a.elder.name}（{a.elder.age} 岁）
                    </strong>
                    <span>
                      {a.elder.house} · {meta.alert_status[a.status]}
                    </span>
                  </div>
                  <span className="muted">{ago(a.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>当前没有待处置的告警</Empty>
          )}
          {d.waiting_handoffs > 0 && (
            <div className="card-note">另有 {d.waiting_handoffs} 个转人工会话等待客服接入</div>
          )}
        </Card>
      </div>
    </div>
  );
}
