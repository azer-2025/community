import { ChevronRight, MessageSquarePlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, type Complaint, type ComplaintStatus, getComplaints, timeText } from '../api';

const TONE: Record<ComplaintStatus, 'blue' | 'orange' | 'green' | 'gray'> = {
  submitted: 'blue',
  processing: 'orange',
  replied: 'green',
  closed: 'gray',
};

export default function Home() {
  const [data, reload, error] = useLoad(getComplaints);
  const navigate = useNavigate();
  return (
    <div className="r-page cp-page">
      <NavBar title="投诉建议" />
      <div className="r-scroll cp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ListSkeleton />
        ) : data.items.length === 0 ? (
          <Empty>
            <Emoji e="💬" size={30} tile={60} color="#3370ff" />
            <p>还没有提交记录</p>
            <small>物业处理后会在这里显示进度和回复。</small>
          </Empty>
        ) : (
          <>
            <div className="r-card cp-overview">
              <Emoji e="📮" size={23} tile={44} color="#3370ff" />
              <span>
                <b>{data.items.length} 条记录</b>
                <small>进度和回复都会保留在这里</small>
              </span>
            </div>
            <div className="r-card cp-list">
              {data.items.map((item) => (
                <CaseRow key={item.id} item={item} />
              ))}
            </div>
          </>
        )}
      </div>
      <div className="cp-actions">
        <Button block onClick={() => navigate(`${BASE}/new`)}>
          <MessageSquarePlus size={20} />
          提交投诉或建议
        </Button>
      </div>
    </div>
  );
}

function CaseRow({ item }: { item: Complaint }) {
  return (
    <Link to={`${BASE}/${item.id}`} className="cp-row">
      <Emoji e={item.kind === 'complaint' ? '📣' : '💡'} size={21} tile={42} color="#3370ff" />
      <span className="cp-main">
        <span className="cp-main-head">
          <b>{item.title}</b>
          <Pill tone={TONE[item.status]}>{item.status_name}</Pill>
        </span>
        <small>
          {item.kind_name} · {item.category_name} · {timeText(item.updated_at)}
        </small>
        <p>{item.reply || item.content}</p>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="r-card cp-list">
      {[0, 1, 2].map((key) => (
        <div className="cp-row" key={key}>
          <Sk w={42} h={42} r={13} />
          <span className="cp-main">
            <Sk w="62%" h={18} />
            <Sk w="45%" h={13} style={{ marginTop: 7 }} />
            <Sk w="88%" h={13} style={{ marginTop: 10 }} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}
