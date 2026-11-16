import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { type Application, BASE, dateText, getApplications, KIND_LOOK } from '../api';
import { rise } from '../parts';

const TONE: Record<string, 'blue' | 'green' | 'orange' | 'gray'> = {
  submitted: 'blue',
  forwarded: 'orange',
  invited: 'green',
  hired: 'green',
  rejected: 'gray',
};
/** 进度条上的四步（未录用不占一格，标在当时停下的那一步后面） */
const FLOW: [string, string][] = [
  ['submitted', '已投递'],
  ['forwarded', '社区转达'],
  ['invited', '约面试'],
  ['hired', '录用'],
];

/** 我的投递：投了哪些岗位，社区招聘专员跟进到哪一步，社区留的话。 */
export default function Applications() {
  const [data, reload, error] = useLoad(getApplications);
  return (
    <div className="r-page jb-page">
      <NavBar title="我的投递" />
      <div className="r-scroll jb-scroll flat">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ApplicationsSkeleton />
        ) : data.items.length === 0 ? (
          <div className="jb-empty jb-in">
            <Emoji e="📋" size={32} tile={60} color="#ff8a3d" className="jb-empty-ic" />
            <b>还没有报过名</b>
            <p>看到合适的岗位，点「我要报名」或「投递简历」，社区跟进的进度会记在这里。</p>
            <Link to={BASE} className="r-btn">
              去看岗位
            </Link>
          </div>
        ) : (
          <>
            <div className="jb-list jb-top">
              {data.items.map((a, k) => (
                <AppCard key={a.id} a={a} i={k} />
              ))}
            </div>
            <p className="jb-note">社区招聘专员会把您的情况转给用人方，约好面试、有了结果都会更新在这里。</p>
          </>
        )}
      </div>
    </div>
  );
}

function AppCard({ a, i }: { a: Application; i: number }) {
  const look = KIND_LOOK[a.job.publisher_kind];
  const reached = a.steps.filter((s) => s.status !== 'rejected').map((s) => s.status);
  const last = a.steps[a.steps.length - 1];
  const said = [...a.steps].reverse().find((s) => s.note);
  const rejected = a.status === 'rejected';
  return (
    <Link to={`${BASE}/j/${a.job.id}`} className="jb-card jb-app jb-in" style={rise(i)}>
      <span className="jb-job">
        <Emoji e={look.e} size={22} tile={42} color={look.color} className="jb-job-ic" />
        <span className="jb-job-body">
          <span className="jb-card-top">
            <b>{a.job.title}</b>
            <Pill tone={TONE[a.status]}>{a.status_name}</Pill>
          </span>
          <span className="jb-meta">
            {a.job.publisher} · {a.job.work_type_name} · {a.job.salary}
          </span>
        </span>
      </span>
      <span className={`jb-flow${rejected ? ' off' : ''}`}>
        {FLOW.map(([st, name]) => (
          <span key={st} className={reached.includes(st) ? 'on' : ''}>
            <i />
            {name}
          </span>
        ))}
      </span>
      {said && (
        <span className="jb-said">
          <Emoji e="💬" size={14} />
          <span className="jb-said-tx">社区说：{said.note}</span>
        </span>
      )}
      {a.note && <p>我的附言：{a.note}</p>}
      <span className="jb-meta">
        {dateText(a.at)}报名{last && last.status !== 'submitted' && ` · ${dateText(last.at)}更新`}
        <ChevronRight size={17} className="jb-go" />
      </span>
    </Link>
  );
}

/** 投递记录还没回来：三张投递卡（来源方块、岗位名和状态胶囊、发布方、四步进度条、日期和箭头），底下说明照常 */
function ApplicationsSkeleton() {
  return (
    <Skeleton>
      <div className="jb-list jb-top">
        {[64, 90, 76].map((w) => (
          <div key={w} className="jb-card jb-app">
            <span className="jb-job">
              <Sk w={42} h={42} r={13} className="jb-sk-t" />
              <span className="jb-job-body">
                <span className="jb-card-top">
                  <Sk w={w} h={17} style={{ margin: '3px 0' }} />
                  <Sk w={56} h={22} className="jb-sk-blue" />
                </span>
                <span className="jb-meta">
                  <Sk w={190} h={13} style={{ margin: '3px 0' }} />
                </span>
              </span>
            </span>
            <span className="jb-flow">
              {FLOW.map(([st, name]) => (
                <span key={st}>
                  <i />
                  {name}
                </span>
              ))}
            </span>
            <span className="jb-meta">
              <Sk w={84} h={13} />
              <Sk w={17} h={17} r={4} className="jb-go" />
            </span>
          </div>
        ))}
      </div>
      <p className="jb-note">社区招聘专员会把您的情况转给用人方，约好面试、有了结果都会更新在这里。</p>
    </Skeleton>
  );
}
