import { CalendarPlus, ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  Emoji,
  Empty,
  ErrorState,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  SourceBadge,
  useLoad,
} from '../../../components';
import { getEntitySource } from '../../../lib/link-bus';
import { BASE, DEMO_UPDATE, dateText, type FamilyPlan, isFamilyPlanDemo, listPlans, today } from '../api';

export default function Home() {
  const [data, reload, error] = useLoad(listPlans);
  const navigate = useNavigate();
  useEffect(() => {
    if (!isFamilyPlanDemo()) return;
    window.addEventListener(DEMO_UPDATE, reload);
    return () => window.removeEventListener(DEMO_UPDATE, reload);
  }, [reload]);
  const upcoming = data?.items.filter((plan) => plan.plan_on >= today()).length ?? 0;
  return (
    <div className="r-page fp-page">
      <NavBar title="家庭规划" />
      <div className="r-scroll fp-scroll">
        {isFamilyPlanDemo() && <p className="fp-demo-note">本机演示 · 测试数据仅保存在当前浏览器</p>}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ListSkeleton />
        ) : data.items.length === 0 ? (
          <Empty>
            <Emoji e="📅" size={30} tile={60} color="#5856d6" />
            <p>还没有家庭计划</p>
            <small>{isFamilyPlanDemo() ? '新增一条计划试试。' : '把要一起做的事记下来，同住的家人也能看到。'}</small>
          </Empty>
        ) : (
          <>
            <div className="r-card fp-summary">
              <Emoji e="🗓️" size={23} tile={44} color="#5856d6" />
              <span>
                <b>{data.items.length} 条家庭计划</b>
                <small>{upcoming ? `接下来有 ${upcoming} 条安排` : '目前没有待办日期'}</small>
              </span>
            </div>
            <div className="r-card fp-list">
              {data.items.map((plan) => (
                <PlanRow key={plan.id} plan={plan} />
              ))}
            </div>
          </>
        )}
      </div>
      <div className="fp-actions">
        <Button block onClick={() => navigate(`${BASE}/new`)}>
          <CalendarPlus size={20} />
          新建计划
        </Button>
      </div>
    </div>
  );
}

function PlanRow({ plan }: { plan: FamilyPlan }) {
  const past = plan.plan_on < today();
  const src = getEntitySource(`fp:${plan.id}`);
  return (
    <Link to={`${BASE}/${plan.id}`} className={`fp-row${past ? ' past' : ''}`}>
      <Emoji e={past ? '🗓️' : '📅'} size={22} tile={44} color="#5856d6" />
      <span className="fp-main">
        <span className="fp-main-head">
          <b>{plan.title}</b>
          <Pill tone={past ? 'gray' : 'blue'}>{past ? '已过日期' : '待安排'}</Pill>
        </span>
        <small style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {dateText(plan.plan_on)}
          {src && <SourceBadge kind={src.kind} label={src.label} />}
        </small>
        <p>{plan.content}</p>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="r-card fp-list">
      {[0, 1, 2].map((key) => (
        <div className="fp-row" key={key}>
          <Sk w={44} h={44} r={13} />
          <span className="fp-main">
            <Sk w="65%" h={18} />
            <Sk w="40%" h={14} style={{ marginTop: 6 }} />
            <Sk w="92%" h={14} style={{ marginTop: 10 }} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}
