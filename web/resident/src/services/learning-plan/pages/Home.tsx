import { ChevronRight, Sparkles } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, dateText, getPlans, type LearningPlan, today } from '../api';

export default function Home() {
  const [data, reload, error] = useLoad(getPlans);
  const navigate = useNavigate();
  return (
    <div className="r-page lp-page">
      <NavBar title="学习规划" />
      <div className="r-scroll lp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ListSkeleton />
        ) : data.items.length === 0 ? (
          <Empty>
            <Emoji e="🎯" size={30} tile={60} color="#3370ff" />
            <p>还没有学习规划</p>
            <small>按孩子的目标和每天可用时间，生成一份可调整的计划。</small>
          </Empty>
        ) : (
          <div className="r-card lp-list">
            {data.items.map((plan) => (
              <PlanRow key={plan.id} plan={plan} />
            ))}
          </div>
        )}
      </div>
      <div className="lp-actions">
        <Button block onClick={() => navigate(`${BASE}/new`)}>
          <Sparkles size={19} />
          生成学习规划
        </Button>
      </div>
    </div>
  );
}

function PlanRow({ plan }: { plan: LearningPlan }) {
  const done = plan.deadline < today();
  return (
    <Link to={`${BASE}/${plan.id}`} className="lp-row">
      <Emoji e={done ? '✅' : '🎯'} size={22} tile={44} color="#3370ff" />
      <span className="lp-main">
        <span className="lp-main-head">
          <b>{plan.title}</b>
          <Pill tone={done ? 'gray' : 'blue'}>{done ? '已到期' : `${plan.daily_minutes} 分钟/天`}</Pill>
        </span>
        <small>
          {plan.child_name} · {plan.grade}
        </small>
        <p>
          截止 {dateText(plan.deadline)} · {plan.goal}
        </p>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="r-card lp-list">
      {[0, 1].map((key) => (
        <div className="lp-row" key={key}>
          <Sk w={44} h={44} r={13} />
          <span className="lp-main">
            <Sk w="64%" h={18} />
            <Sk w="42%" h={13} style={{ marginTop: 7 }} />
            <Sk w="90%" h={13} style={{ marginTop: 10 }} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}
