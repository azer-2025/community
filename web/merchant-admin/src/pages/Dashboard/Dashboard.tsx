import { ChevronRight, Star } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type Board, getBoard, getReviews, type ReviewSummary } from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import { Badge, Card, Empty, Loading, PageHead, Stat, useLoad } from '../../components';
import { fmtClock } from '../../format';
import { money, shortDay, yuan } from '../../money';
import { useSession } from '../../session';
import './dashboard.css';

interface Dash {
  board: Board;
  reviews: ReviewSummary;
}

export default function Dashboard() {
  const { me } = useSession();
  const [d, reload, error] = useLoad<Dash>(async () => {
    const [board, reviews] = await Promise.all([getBoard(), getReviews({ unreplied: true })]);
    return { board, reviews: reviews.summary };
  }, []);
  useShopLive(reload);

  if (!d) return error ? <LoadError message={error} onRetry={reload} /> : <Loading />;
  const { board, reviews } = d;
  const s = board.stats;
  const pending = board.orders.filter((o) => o.status === 'new').length;
  const max = Math.max(1, ...board.week.map((x) => x.revenue_fen));
  const hour = new Date().getHours();
  const greet = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';

  return (
    <div className="page">
      <PageHead
        title={`${greet}，${me.user.name}`}
        sub={`${me.merchant.name} · ${me.merchant.category} · 共 ${me.merchant.store_list.length} 家门店`}
      />

      <div className="stats">
        <Stat label="今日订单" value={s.orders} unit="单" foot={`已取消 ${s.cancelled} 单`} />
        <Stat
          label="今日营业额"
          value={yuan(s.revenue_fen)}
          unit="元"
          foot={
            <b className={s.vs_yesterday !== null && s.vs_yesterday < 0 ? 'red' : ''}>
              {s.vs_yesterday === null
                ? '昨天此刻还没有单'
                : `比昨天同一时刻 ${s.vs_yesterday > 0 ? '+' : ''}${s.vs_yesterday}%`}
            </b>
          }
        />
        <Stat
          label="待接单"
          value={pending}
          unit="单"
          foot={pending > 0 ? <Link to="/orders">去接单</Link> : '暂时没有新订单'}
        />
        <Stat
          label="未回复差评"
          value={reviews.low_unreplied}
          unit="条"
          foot={
            <>
              近 {reviews.days ?? 30} 天差评 {reviews.low} 条 · 平均分 {reviews.avg === null ? '—' : reviews.avg}
            </>
          }
        />
      </div>

      <div className="grid-2-1">
        <Card
          title="近 7 天营业额"
          extra={
            <Link className="link" to="/reports">
              经营报告 <ChevronRight size={14} />
            </Link>
          }
        >
          <div className="bars">
            {board.week.map((x) => (
              <div className="bar-col" key={x.day}>
                <div className="bar-track">
                  <div className="bar" style={{ height: `${Math.max(4, (x.revenue_fen / max) * 100)}%` }}>
                    <span className="bar-num">{money(x.revenue_fen)}</span>
                    <div className="bar-stack">
                      <i className="b-ai" style={{ flexGrow: 1 }} />
                    </div>
                  </div>
                </div>
                <span className="bar-label">{shortDay(x.day)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="今日热卖" pad={false}>
          {s.top.length ? (
            <ul className="list">
              {s.top.slice(0, 6).map((t) => (
                <li key={t.name}>
                  <div className="list-main">
                    <strong>{t.name}</strong>
                    <span>
                      {t.qty} 件 · {money(t.revenue_fen)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>今天还没有卖出的商品</Empty>
          )}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="需要马上处理" pad={false}>
          <ul className="list">
            <li>
              <Badge tone={pending ? 'orange' : 'green'} dot>
                订单
              </Badge>
              <div className="list-main">
                <strong>{pending ? `${pending} 个新订单等接单` : '订单都接完了'}</strong>
                <span>居民下单后，备好、完成都在这张处理</span>
              </div>
              <Link className="link" to="/orders">
                接单管理
              </Link>
            </li>
            <li>
              <Badge tone={reviews.low_unreplied ? 'red' : 'green'} dot>
                评价
              </Badge>
              <div className="list-main">
                <strong>{reviews.low_unreplied ? `${reviews.low_unreplied} 条差评还没回复` : '差评都回复了'}</strong>
                <span>回复能在居民端看到，店里也能让 AI 店长拟一版</span>
              </div>
              <Link className="link" to="/reviews">
                去回复
              </Link>
            </li>
            <li>
              <Star size={16} className="muted" />
              <div className="list-main">
                <strong>今日评分 {reviews.avg === null ? '还没有评价' : `${reviews.avg} 分`}</strong>
                <span>
                  近 {reviews.days ?? 30} 天共 {reviews.count} 条评价
                </span>
              </div>
              <Link className="link" to="/reviews">
                全部评价
              </Link>
            </li>
          </ul>
        </Card>
        <Card
          title="最近订单"
          extra={
            <Link className="link" to="/orders">
              全部 <ChevronRight size={14} />
            </Link>
          }
          pad={false}
        >
          {board.orders.length ? (
            <ul className="list">
              {board.orders.slice(0, 5).map((o) => (
                <li key={o.id}>
                  <Badge tone={orderTone(o.status)}>{o.status_name}</Badge>
                  <div className="list-main">
                    <strong>
                      {o.no} · {o.mode_name}
                    </strong>
                    <span>
                      {o.store} · {o.who}
                    </span>
                  </div>
                  <div className="dash-order-right">
                    <b>{money(o.pay_fen)}</b>
                    <span className="muted small">{fmtClock(o.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>今天还没有订单</Empty>
          )}
        </Card>
      </div>

      <Card title="快捷入口">
        <div className="dash-links">
          <Link to="/orders">接单管理</Link>
          <Link to="/activities">商家活动</Link>
          <Link to="/coupons">优惠券</Link>
          <Link to="/products">商品库存</Link>
          <Link to="/booking">到店排队</Link>
          <Link to="/reports">经营报告</Link>
          <Link to="/money">结算</Link>
          <Link to="/reviews">售后评价</Link>
        </div>
      </Card>
    </div>
  );
}

function orderTone(status: string): 'blue' | 'orange' | 'green' | 'red' | 'brand' {
  if (status === 'new') return 'orange';
  if (status === 'making') return 'blue';
  if (status === 'ready') return 'brand';
  if (status === 'done') return 'green';
  return 'red';
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="page">
      <Empty>
        {message}{' '}
        <button className="btn sm" onClick={onRetry}>
          重试
        </button>
      </Empty>
    </div>
  );
}
