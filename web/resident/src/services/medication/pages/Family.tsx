import { Check, Lock, ShieldCheck } from 'lucide-react';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { getPeople, getViewers } from '../api';
import { hueOf, initial, stagger } from '../look';
import { usePatient } from '../patient';

/** 能看的人还没回来：「能看到的人 · 几位」+ 一列家人（头像圈、名字、关系 · 凭什么能看、右边胶囊） */
function ViewersSkeleton() {
  return (
    <Skeleton>
      <div className="md-sec">
        <h3>能看到的人</h3>
        <Sk w={32} h={15} r={5} />
      </div>
      <div className="md-card md-list">
        {['56%', '72%', '64%'].map((w) => (
          <div key={w} className="md-li">
            <Sk w={42} h={42} r="50%" />
            <span className="md-li-tx">
              <Sk w={52} h={17} r={6} style={{ margin: '3px 0' }} />
              <Sk w={w} h={13} r={5} style={{ margin: '2px 0' }} />
            </span>
            <Sk w={50} h={22} r={11} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/**
 * 谁能看（原型 A1-52「家属查看」，A3-40）：同户成员不用另外授权；不同户的子女要老人签了授权书、
 * 手机号登记在老人档案的家属联系人里（D-208）。在看家人的，说明是凭什么能看。
 */
export default function Family() {
  const { id } = usePatient();
  const [viewers, reload, error] = useLoad(() => getViewers(id), [id]);
  const [people] = useLoad(getPeople, []);
  const who = id === undefined ? undefined : people?.find((p) => p.id === id);
  return (
    <div className="r-page md-page">
      <NavBar title={who ? `${who.name}的用药` : '谁能看我的用药'} />
      <div className="r-scroll md-scroll">
        {who && (
          <p className="md-for md-in" style={stagger(0)}>
            <ShieldCheck size={16} strokeWidth={2} />
            {who.kind === 'authorized'
              ? `您登记在${who.name}的老人档案里，${who.name}签了授权书，所以您能看、能帮着加药。`
              : `您和${who.name}是同户家人，不用另外授权。`}
          </p>
        )}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !viewers ? (
          <ViewersSkeleton />
        ) : (
          <>
            <div className="md-sec md-in" style={stagger(1)}>
              <h3>能看到的人</h3>
              <span>{viewers.length} 位</span>
            </div>
            {viewers.length === 0 ? (
              <p className="md-empty">除了{who ? who.name : '您'}自己，没有别人能看到。</p>
            ) : (
              <div className="md-card md-list">
                {viewers.map((v, i) => (
                  <div key={`${v.kind}-${v.name}`} className="md-li md-in" style={stagger(i + 2)}>
                    <i
                      className={`md-av lg${v.kind === 'authorized' && !v.bound ? ' dim' : ''}`}
                      style={{ background: hueOf(v.name) }}
                    >
                      {initial(v.name)}
                    </i>
                    <span className="md-li-tx">
                      <b>{v.name}</b>
                      <small>
                        {v.relation} ·{' '}
                        {v.kind === 'household'
                          ? '同户家人'
                          : v.bound
                            ? '老人档案里授权的家属'
                            : '已授权，登记的手机号还没绑定居民端'}
                      </small>
                    </span>
                    {v.kind === 'household' ? (
                      <Pill tone="gray">同户</Pill>
                    ) : v.bound ? (
                      <Pill tone="green">已授权</Pill>
                    ) : (
                      <Pill tone="gray">还没绑定</Pill>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="md-card md-can md-in" style={stagger(viewers.length + 2)}>
              <b>他们能做的</b>
              <ul>
                <li>
                  <Check size={16} strokeWidth={2.6} />
                  看在吃的药、每天的提醒时间和吃没吃
                </li>
                <li>
                  <Check size={16} strokeWidth={2.6} />
                  帮着拍药盒加药、改提醒时间、停用
                </li>
              </ul>
              <b>看不到的</b>
              <ul className="no">
                <li>
                  <Lock size={16} strokeWidth={2.2} />
                  别的户、没有授权的人都看不到
                </li>
                <li>
                  <Lock size={16} strokeWidth={2.2} />
                  物业后台、值班也看不到用药
                </li>
              </ul>
            </div>
            <p className="md-sub md-pad">家属授权在老人档案里登记，要加人或取消，到物业服务中心办。</p>
          </>
        )}
      </div>
    </div>
  );
}
