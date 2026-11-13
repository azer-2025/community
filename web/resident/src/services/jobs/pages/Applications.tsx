import { ChevronRight, ClipboardList } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, dateText, getApplications } from '../api';
import { rise } from '../parts';

const TONE: Record<string, 'blue' | 'green' | 'orange' | 'gray'> = {
  submitted: 'blue',
  viewed: 'orange',
  invited: 'green',
  rejected: 'gray',
};

/** 我的投递：投了哪些岗位、状态。 */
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
            <span>
              <ClipboardList size={28} strokeWidth={1.6} />
            </span>
            <b>还没有投过</b>
            <p>看到合适的岗位，点「投递简历」就会记到这里。</p>
            <Link to={BASE} className="r-btn">
              去看岗位
            </Link>
          </div>
        ) : (
          <>
            <div className="jb-list jb-top">
              {data.items.map((a, k) => (
                <Link key={a.id} to={`${BASE}/j/${a.job.id}`} className="jb-card jb-in" style={rise(k)}>
                  <span className="jb-card-top">
                    <b>{a.job.title}</b>
                    <Pill tone={TONE[a.status]}>{a.status_name}</Pill>
                  </span>
                  <span className="jb-meta">
                    {a.job.enterprise} · {a.job.salary}
                  </span>
                  {a.note && <p>附言：{a.note}</p>}
                  <span className="jb-meta">
                    {dateText(a.at)}投递
                    <ChevronRight size={17} className="jb-go" />
                  </span>
                </Link>
              ))}
            </div>
            <p className="jb-note">企业看过简历、约面试后，这里的状态会跟着变。</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 投递记录还没回来：三张投递卡（岗位名和状态胶囊、公司和薪资、投递日期和箭头），底下说明照常 */
function ApplicationsSkeleton() {
  return (
    <Skeleton>
      <div className="jb-list jb-top">
        {[64, 90, 76].map((w) => (
          <div key={w} className="jb-card">
            <span className="jb-card-top">
              <Sk w={w} h={17} style={{ margin: '3px 0' }} />
              <Sk w={56} h={22} className="jb-sk-blue" />
            </span>
            <span className="jb-meta">
              <Sk w={200} h={13} style={{ margin: '3px 0' }} />
            </span>
            <span className="jb-meta">
              <Sk w={84} h={13} />
              <Sk w={17} h={17} r={4} className="jb-go" />
            </span>
          </div>
        ))}
      </div>
      <p className="jb-note">企业看过简历、约面试后，这里的状态会跟着变。</p>
    </Skeleton>
  );
}
