import { Clock, MapPin, Phone, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { distanceText, getOptions, getVenues } from '../api';

/** 社区健身房、球馆：按种类筛选，近的在前。 */
export default function Venues() {
  const [kind, setKind] = useState('');
  const [opt] = useLoad(getOptions);
  const [list, reload, error] = useLoad(() => getVenues(kind || undefined), [kind]);

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!list) body = <VenuesSkeleton />;
  else if (!list.length) body = <Empty>附近还没有登记这种场馆</Empty>;
  else
    body = list.map((v) => (
      <section key={v.id} className="r-card ft-venue">
        <header>
          <b>{v.name}</b>
          <small>
            {v.kind_name} · {distanceText(v.distance_m)}
          </small>
        </header>
        <p className="ft-meta">
          <MapPin size={15} />
          {v.address}
        </p>
        <p className="ft-meta">
          <Clock size={15} />
          {v.hours}
        </p>
        <p className="ft-meta">
          <Wallet size={15} />
          {v.price}
        </p>
        {v.tags.length > 0 && (
          <div className="ft-tags">
            {v.tags.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        )}
        {v.intro && <p className="ft-sub">{v.intro}</p>}
        {v.phone && (
          <a className="ft-go" href={`tel:${v.phone}`}>
            <Phone size={15} /> 打电话 {v.phone}
          </a>
        )}
      </section>
    ));

  return (
    <div className="r-page ft-page">
      <NavBar title="社区场馆" />
      <div className="r-scroll ft-scroll">
        <div className="ft-tabs scroll" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!kind}
            className={!kind ? 'on' : ''}
            onClick={() => setKind('')}
          >
            全部
          </button>
          {!opt && [64, 70, 80, 70].map((w) => <Sk key={w} w={w} h={36} r={18} style={{ flex: 'none' }} />)}
          {Object.entries(opt?.venue_kinds ?? {}).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={kind === k ? 'on' : ''}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
        </div>
        {body}
        <p className="ft-note">场馆信息是社区整理的，去之前最好先打电话问一下开放时间。</p>
      </div>
    </div>
  );
}

/** 场馆列表骨架：三张场馆卡（名字 + 种类距离、地址/时间/价格三行带图标、两个标签、两行介绍） */
function VenuesSkeleton() {
  return (
    <Skeleton>
      {['48%', '56%', '40%'].map((w, i) => (
        <section key={w} className="r-card ft-venue">
          <header className="ft-sk-mid">
            <Sk w={w} h={17} style={{ margin: '4px 0' }} />
            <Sk w={90} h={13} />
          </header>
          {[120, 60, 50].map((m) => (
            <p key={m} className="ft-meta">
              <Sk w={15} h={15} r={4} />
              <Sk w={m} h={15} style={{ margin: '4px 0' }} />
            </p>
          ))}
          <div className="ft-tags">
            <Sk w={64} h={22} r={10} />
            <Sk w={40} h={22} r={10} />
          </div>
          <SkText widths={['94%', '64%']} size={15} gap={9} style={{ marginTop: 14 }} />
          {i > 0 && <Sk w={170} h={17} className="ft-sk-brand" style={{ marginTop: 18 }} />}
        </section>
      ))}
    </Skeleton>
  );
}
