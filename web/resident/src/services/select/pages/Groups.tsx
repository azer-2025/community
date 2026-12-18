import { Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, listGroups } from '../api';
import { GroupCard, GroupCardSk } from '../cards';
import { Hero } from '../parts';

/** 拼团接龙：邻居发起的接龙，没截止的在前（按截止时间），后面是最近截止的；右下角发起一个。 */
export default function Groups() {
  const [list, reload, error] = useLoad(listGroups);
  const live = list?.items.filter((g) => !g.closed) ?? [];
  const ended = list?.items.filter((g) => g.closed) ?? [];

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="拼团接龙" />
      <div className="r-scroll sl-scroll">
        <Hero
          title={
            <>
              邻居一起团
              <br />
              价钱更实在
            </>
          }
          sub="像群里接龙一样，接上就算一份；到了人数就成团"
          art={['🤝', '🦀', '🍊', '🥟']}
        >
          <div className="sl-hero-nums">
            {list ? (
              <>
                <span>
                  <b>{live.length}</b> 个接龙中
                </span>
                <span>
                  <b>{live.reduce((n, g) => n + g.people, 0)}</b> 位邻居接了
                </span>
              </>
            ) : (
              <Sk w={170} h={18} r={6} />
            )}
          </div>
        </Hero>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <Skeleton className="sl-list">
            <GroupCardSk />
            <GroupCardSk />
          </Skeleton>
        ) : list.items.length === 0 ? (
          <Empty>还没有人发起接龙，来发第一个吧</Empty>
        ) : (
          <>
            <div className="sl-sec-h">
              <h2>正在接龙</h2>
            </div>
            {live.length === 0 ? (
              <p className="sl-empty">现在没有进行中的接龙</p>
            ) : (
              <div className="sl-list">
                {live.map((g, i) => (
                  <GroupCard key={g.id} g={g} i={i} />
                ))}
              </div>
            )}
            {ended.length > 0 && (
              <>
                <div className="sl-sec-h">
                  <h2>最近截止</h2>
                </div>
                <div className="sl-list">
                  {ended.map((g, i) => (
                    <GroupCard key={g.id} g={g} i={i} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
        <p className="sl-foot">钱和货由发起人和接龙的邻居线下对接，平台不收钱</p>
      </div>
      <Link to={`${BASE}/group/new`} className="sl-fab">
        <Plus size={20} strokeWidth={2.6} />
        发起接龙
      </Link>
    </div>
  );
}
