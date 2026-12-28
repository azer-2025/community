import { Phone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleChipGroup, Emoji, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { distanceText, getPlaces } from '../api';

const TABS = [
  ['all', '全部'],
  ['hospital', '宠物医院'],
  ['shop', '宠物店'],
] as const;

/** 附近宠物店和宠物医院：附近商圈里「宠物」分类的店，按距离排，点进去是店铺页（可买单、看评价）。 */
export default function Places() {
  const [list, reload, error] = useLoad(getPlaces);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('all');
  const shown = (list ?? []).filter((p) => tab === 'all' || (tab === 'hospital') === p.hospital);
  return (
    <div className="r-page pt-page">
      <NavBar title="附近宠物店" />
      <div className="r-scroll pt-scroll">
        <div style={{ margin: '12px 16px 0' }}>
          <AppleChipGroup
            options={TABS.map(([k, v]) => ({ value: k, label: v }))}
            value={tab}
            onChange={setTab}
            ariaLabel="筛选附近宠物店"
            variant="track"
            fullWidth
          />
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <PlacesSkeleton />
        ) : shown.length === 0 ? (
          <Empty>附近还没有登记这类店</Empty>
        ) : (
          <div key={tab} className="pt-list ap-pane-enter">
            {shown.map((p) => (
              <div key={p.id} className="pt-row">
                <Link to={`/s/community/shop/${p.id}`} className="pt-row" style={{ padding: 0, flex: 1, minWidth: 0 }}>
                  {p.cover ? (
                    <img className="pt-cover" src={p.cover} alt="" />
                  ) : (
                    <span className="pt-cover">
                      <Emoji e={p.hospital ? '🏥' : '🐾'} size={28} />
                    </span>
                  )}
                  <div className="pt-row-main">
                    <b>{p.name}</b>
                    <small>
                      {distanceText(p.distance_m)} · {p.landmark || p.sub}
                    </small>
                    <small>{p.hours}</small>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                      <Pill tone={p.hospital ? 'red' : 'gray'}>{p.sub || (p.hospital ? '宠物医院' : '宠物店')}</Pill>
                      {p.tags.slice(0, 2).map((t) => (
                        <Pill key={t} tone="gray">
                          {t}
                        </Pill>
                      ))}
                    </div>
                  </div>
                </Link>
                {p.phone && (
                  <a className="pt-x" href={`tel:${p.phone}`} aria-label={`打电话给${p.name}`}>
                    <Phone size={20} />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="pt-note">店来自「社区 → 附近」的商家，宠物医院夜里急诊请先打电话确认。</p>
      </div>
    </div>
  );
}

/** 店铺列表：每行封面图、店名、距离地标、营业时间、两三个标签，右边电话 */
function PlacesSkeleton() {
  return (
    <Skeleton className="pt-list">
      {['52%', '44%', '60%', '48%'].map((w) => (
        <div key={w} className="pt-row">
          <Sk w={52} h={52} r={12} />
          <div className="pt-row-main">
            <Sk w={w} h={16} r={5} />
            <Sk w="58%" h={12} style={{ marginTop: 7 }} />
            <Sk w="40%" h={12} style={{ marginTop: 6 }} />
            <div style={{ display: 'flex', gap: 4, marginTop: 7 }}>
              <Sk w={60} h={20} r={10} />
              <Sk w={64} h={20} r={10} />
            </div>
          </div>
          <Sk w={20} h={20} r={6} style={{ margin: '0 12px' }} />
        </div>
      ))}
    </Skeleton>
  );
}
