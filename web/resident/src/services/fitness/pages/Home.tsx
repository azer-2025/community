import { Camera, ChevronRight, ClipboardList, MapPin, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BASE, getHome, makePlan } from '../api';

/** 排计划（十几秒到几十秒）：按钮转圈，下面一句等待文案 */
export function usePlanMaker(onDone: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    makePlan().then(
      () => {
        setBusy(false);
        toast('计划排好了');
        onDone();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return { busy, run };
}

export function AiTag() {
  return (
    <span className="ft-ai">
      <Sparkles size={12} strokeWidth={2.2} />
      AI 生成
    </span>
  );
}

function Entries() {
  const rows = [
    { to: `${BASE}/form`, icon: <Camera size={20} />, title: '拍照纠正动作', sub: '拍几张练的样子，看哪里要改' },
    {
      to: `${BASE}/venues`,
      icon: <MapPin size={20} />,
      title: '社区健身房、球馆',
      sub: '附近能练的地方，开放时间和价格',
    },
    { to: `${BASE}/profile`, icon: <ClipboardList size={20} />, title: '改问卷', sub: '目标、时间、器械变了就改一下' },
  ];
  return (
    <div className="ft-list">
      {rows.map((r) => (
        <Link key={r.to} to={r.to} className="ft-row">
          <span className="ft-row-ic">{r.icon}</span>
          <span className="ft-row-tx">
            <b>{r.title}</b>
            <small>{r.sub}</small>
          </span>
          <ChevronRight size={18} className="ft-row-go" />
        </Link>
      ))}
    </div>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const [home, reload, error] = useLoad(getHome);
  const maker = usePlanMaker(reload);

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!home) body = <HomeSkeleton />;
  else if (!home.profile)
    body = (
      <div className="r-card ft-intro">
        <h2>先回答几个问题</h2>
        <p>说说想练成什么样、每周有几天、家里有什么器械，教练给您排 4 周的训练计划。</p>
        <Button block onClick={() => navigate(`${BASE}/profile`)}>
          填问卷（1 分钟）
        </Button>
      </div>
    );
  else if (!home.plan)
    body = (
      <div className="r-card ft-intro">
        <h2>问卷填好了</h2>
        <p>
          按您填的情况排一份 4 周计划，每周 {home.profile.days_per_week} 天，每次 {home.profile.minutes} 分钟左右。
        </p>
        <Button block loading={maker.busy} onClick={maker.run}>
          {maker.busy ? '教练正在排计划…' : '排计划'}
        </Button>
        {maker.busy && <p className="ft-sub">要十几秒到几十秒，别关页面</p>}
      </div>
    );
  else {
    const { plan, stats, next } = home;
    body = (
      <>
        {stats && (
          <section className="r-card ft-hero">
            <div className="ft-hero-top">
              <small>
                第 {stats.week} 周 · 共 4 周 <AiTag />
              </small>
              <b>{stats.rate}%</b>
            </div>
            <div className="ft-bar" role="img" aria-label={`完成 ${stats.rate}%`}>
              <i style={{ width: `${Math.min(stats.rate, 100)}%` }} />
            </div>
            <p className="ft-sub">
              到这周该练 {stats.due} 次，练了 {stats.done} 次，一共 {stats.minutes} 分钟
            </p>
          </section>
        )}
        {stats?.too_hard && (
          <div className="ft-warn">
            <TriangleAlert size={18} />
            <span>最近几次都觉得太累，可以去「改问卷」把基础或时间调低，重新排一份轻一点的计划。</span>
          </div>
        )}
        <h2 className="r-sec-title">今天练什么</h2>
        {next ? (
          <div className="r-card ft-today">
            <small>
              第 {next.week} 周 · 第 {next.day} 天 · {next.minutes} 分钟
            </small>
            <h3>{next.title}</h3>
            <p>{next.items.map((i) => i.name).join('、')}</p>
            {stats?.trained_today && <p className="ft-sub">今天已经练过一次了，休息一下也行</p>}
            <Button block onClick={() => navigate(`${BASE}/day?week=${next.week}&day=${next.day}`)}>
              去练
            </Button>
          </div>
        ) : (
          <div className="r-card ft-today">
            <h3>这周的都练完了</h3>
            <p>好好休息，下周接着练。</p>
          </div>
        )}
        <Link to={`${BASE}/plan`} className="r-card ft-link">
          <span>查看完整 4 周计划</span>
          <ChevronRight size={18} />
        </Link>
        {plan.summary && <p className="ft-tip">{plan.summary}</p>}
      </>
    );
  }

  return (
    <div className="r-page ft-page">
      <NavBar title="健身教练" />
      <div className="r-scroll ft-scroll">
        {body}
        {home && (
          <>
            <h2 className="r-sec-title">更多</h2>
            <Entries />
            <p className="ft-note">{home.disclaimer}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 首页骨架：进度卡（第几周、百分比、进度条、一行统计）、「今天练什么」卡（几行字 + 去练按钮）、看完整计划一行、计划说明几行、「更多」入口照常 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <section className="r-card ft-hero">
        <div className="ft-hero-top ft-sk-mid">
          <Sk w={180} h={15} />
          <Sk w={64} h={26} r={8} className="ft-sk-brand" />
        </div>
        <Sk w="100%" h={8} r={4} style={{ marginTop: 18 }} />
        <Sk w="84%" h={15} style={{ marginTop: 18 }} />
      </section>
      <h2 className="r-sec-title">今天练什么</h2>
      <div className="r-card ft-today ft-sk-col" style={{ gap: 14 }}>
        <Sk w={170} h={15} />
        <Sk w={110} h={19} r={6} />
        <SkText widths={['96%', '62%']} size={16} gap={12} />
        <Sk w="100%" h={50} r={12} className="ft-sk-brand" />
      </div>
      <div className="r-card ft-link">
        <Sk w={150} h={17} />
        <Sk w={18} h={18} r={4} />
      </div>
      <SkText widths={['96%', '92%', '94%', '50%']} size={15} gap={8} style={{ margin: '16px 20px 0' }} />
      <h2 className="r-sec-title">更多</h2>
      <Entries />
    </Skeleton>
  );
}
