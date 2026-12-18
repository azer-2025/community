import { BellRing, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, dayText, getApplications, STATUS_TONE } from '../api';
import { rise } from '../parts';

/** 申请还没回来：三张申请卡（政策名 + 进度胶囊、备注或材料几项、提醒日期） */
function ApplicationsSkeleton() {
  return (
    <Skeleton className="po-list">
      {[
        ['86%', '48%', 96],
        ['62%', '', 0],
        ['90%', '40%', 96],
      ].map(([name, two, remind]) => (
        <div key={String(name)} className="po-card">
          <span className="po-card-top">
            <span className="po-sk-name">
              <Sk w={name} h={17} r={6} />
              {two && <Sk w={two} h={17} r={6} />}
            </span>
            <Sk w={60} h={22} r={11} />
          </span>
          <Sk w="46%" h={15} r={5} style={{ margin: '3px 0' }} />
          <span className="po-card-foot">
            {remind ? <Sk w={remind} h={13} r={5} style={{ margin: '3px 0' }} /> : null}
            <Sk w={110} h={13} r={5} style={{ margin: '3px 0' }} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

/** 我的申请（B5-44）：自己记的进度、材料备了几项、哪天提醒。点进去在政策详情里改。 */
export default function Applications() {
  const [data, reload, error] = useLoad(getApplications);
  return (
    <div className="r-page bl-page po-page">
      <BillsHeader title="我的申请" />
      <div className="r-scroll po-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ApplicationsSkeleton />
        ) : data.items.length === 0 ? (
          <div className="po-empty po-in">
            <Emoji e="📋" size={34} tile={64} color="var(--brand)" />
            <b>还没有记过申请</b>
            <p>在政策详情里点「记录申请」，或者勾一项材料，就会记到这里，还能设个提醒。</p>
            <Link to={BASE} className="r-btn">
              去看政策
            </Link>
          </div>
        ) : (
          <>
            <div className="po-list">
              {data.items.map((a, i) => (
                <Link key={a.id} to={`${BASE}/p/${a.code}`} className="po-card po-in" style={rise(i)}>
                  <span className="po-card-top">
                    <b>{a.name}</b>
                    <Pill tone={STATUS_TONE[a.status]}>本人记录 · {a.status}</Pill>
                  </span>
                  <span className="po-why">
                    {a.materials ? `材料备好 ${a.ready.length} / ${a.materials} 项` : '待查看材料'}
                    {a.note ? ` · ${a.note}` : ''}
                  </span>
                  <span className="po-card-foot">
                    {a.policy_status !== '上架' && <span className="po-off">政策已下架</span>}
                    {a.remind_on && (
                      <span className={`po-remind${a.reminded ? ' done' : ''}`}>
                        <BellRing size={14} />
                        {dayText(a.remind_on)}
                        {a.reminded ? '已提醒' : '提醒我'}
                      </span>
                    )}
                    {a.time_limit && <span className="po-limit">{a.time_limit}</span>}
                    <ChevronRight size={17} className="po-go" />
                  </span>
                </Link>
              ))}
            </div>
            <p className="po-foot-note">
              申请状态由您自己记，平台不对接政府系统。到了提醒日期上午 9 点在「消息」里提醒您。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
