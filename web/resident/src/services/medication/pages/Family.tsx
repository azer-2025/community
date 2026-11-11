import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { getPeople, getViewers } from '../api';
import { usePatient } from '../patient';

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
    <div className="r-page">
      <NavBar title={who ? `${who.name}的用药` : '谁能看我的用药'} />
      <div className="r-scroll">
        {who && (
          <p className="md-for">
            {who.kind === 'authorized'
              ? `您登记在${who.name}的老人档案里，${who.name}签了授权书，所以您能看、能帮着加药。`
              : `您和${who.name}是同户家人，不用另外授权。`}
          </p>
        )}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !viewers ? (
          <Loading />
        ) : (
          <>
            <h3 className="r-sec-title">能看到的人</h3>
            {viewers.length === 0 ? (
              <p className="md-empty">除了{who ? who.name : '您'}自己，没有别人能看到。</p>
            ) : (
              <div className="r-card md-list">
                {viewers.map((v) => (
                  <div key={`${v.kind}-${v.name}`} className="md-li">
                    <span className="md-li-tx">
                      <b>{v.name}</b>
                      <small>
                        {v.relation} ·{' '}
                        {v.kind === 'household'
                          ? '同户，不用另外授权'
                          : v.bound
                            ? '不同户，老人档案里有家属授权'
                            : '老人档案里有家属授权，用登记的手机号绑定居民端后就能看'}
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
            <div className="r-card md-can">
              <b>他们能做的</b>
              <ul>
                <li>看在吃的药、每天的提醒时间和吃没吃</li>
                <li>帮着拍药盒加药、改提醒时间、停用</li>
              </ul>
              <b>看不到的</b>
              <ul>
                <li>别的户、没有授权的人都看不到</li>
                <li>物业后台、值班也看不到用药</li>
              </ul>
            </div>
            <p className="md-sub md-pad">家属授权在老人档案里登记，要加人或取消，到物业服务中心办。</p>
          </>
        )}
      </div>
    </div>
  );
}
