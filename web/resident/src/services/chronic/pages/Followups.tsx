import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, Empty, ErrorState, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, dayText, getFollowups } from '../api';
import { usePatient } from '../patient';

export default function Followups() {
  const { id, qs } = usePatient();
  const [rows, reload, error] = useLoad(() => getFollowups(id), [id]);
  const next = rows?.[0]?.next_on;
  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="随访记录" />
      <div className="r-scroll cr-scroll">
        <p className="cr-tip">随访由社区卫生服务中心的家庭医生团队录入，上门、电话、门诊都会记在这里。</p>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rows ? (
          <FollowupsSkeleton />
        ) : rows.length === 0 ? (
          <Empty>
            <Emoji e="👨‍⚕️" size={34} />
            <p>还没有随访记录</p>
            <small>签约家庭医生后，每次随访的情况和嘱咐会出现在这里</small>
          </Empty>
        ) : (
          <>
            {next && (
              <div className="r-card cr-next">
                <Emoji e="📅" size={21} />
                下次随访大约在 <b>{dayText(next)}</b>
              </div>
            )}
            <ul className="cr-fu">
              {rows.map((f) => (
                <li key={f.id}>
                  <Link to={`${BASE}/followups/${f.id}${qs}`} className="cr-row">
                    <Emoji e="👨‍⚕️" size={21} tile={40} color="#3370ff" />
                    <div className="cr-row-tx">
                      <b>
                        {dayText(f.visited_on)} · {f.doctor}医生 <Pill tone="blue">{f.way_name}</Pill>
                      </b>
                      <small>{f.brief}</small>
                    </div>
                    <ChevronRight size={18} className="cr-row-go" />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

/** 随访列表骨架：「下次随访」一张小卡 + 随访行 3 条（图标方块、日期·医生·方式标签、一句摘要） */
function FollowupsSkeleton() {
  return (
    <Skeleton>
      <div className="r-card cr-next">
        <Sk w={21} h={21} r={6} />
        <Sk w="56%" h={15} />
      </div>
      <ul className="cr-fu">
        {['82%', '64%', '76%'].map((w) => (
          <li key={w} className="cr-row">
            <Sk w={40} h={40} r={13} />
            <div className="cr-row-tx">
              <span className="cr-sk-line">
                <Sk w="54%" h={19} />
                <Sk w={40} h={22} />
              </span>
              <Sk w={w} h={13} style={{ marginTop: 9 }} />
            </div>
            <Sk w={18} h={18} r={4} />
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
