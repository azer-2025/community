import { BellRing, ChevronRight, ClipboardList } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, dayText, getApplications, STATUS_TONE } from '../api';
import { rise } from '../parts';

/** 我的申请（B5-44）：自己记的进度、材料备了几项、哪天提醒。点进去在政策详情里改。 */
export default function Applications() {
  const [data, reload, error] = useLoad(getApplications);
  return (
    <div className="r-page po-page">
      <NavBar title="我的申请" />
      <div className="r-scroll po-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <div className="po-empty po-in">
            <span>
              <ClipboardList size={30} strokeWidth={1.6} />
            </span>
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
                    <Pill tone={STATUS_TONE[a.status]}>{a.status}</Pill>
                  </span>
                  <span className="po-why">
                    {a.note || (a.materials ? `材料备好 ${a.ready.length} / ${a.materials} 项` : '没有备注')}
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
