import { BadgeCheck, CalendarDays, Clock3, MessageSquarePlus, PencilLine, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar } from '../../../components';
import { getStudio, type MyStudio, type Studio as StudioT } from '../opc-api';
import { Avatar } from '../ui';
import { lookOf, PinnedMark, tint } from './look';
import { OPC } from './Pane';

type Shown = (StudioT & { mine: false }) | (MyStudio & { mine: true });

/**
 * 手艺人主页：分类色的头图、招牌名、手艺人、帮过几次、有空的时间、简介、会做的活和价格；社区推荐的标「推荐」。
 * 邻居点「找 TA 帮忙」发一条需求（标题带上招牌名和活儿），发出去后给手艺人发消息，他点「我来接」就在私信里谈，
 * 双方都看不到手机号（D-140）。自己的主页能看审核状态、去改。
 */
export default function Studio() {
  const id = Number(useParams().id);
  const [s, setS] = useState<Shown>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    getStudio(id).then(setS, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  if (error)
    return (
      <div className="r-page op-page">
        <NavBar title="手艺人" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  if (!s)
    return (
      <div className="r-page op-page">
        <NavBar title="手艺人" />
        <Loading />
      </div>
    );

  const { icon: Icon, color } = lookOf(s.field);
  const ask = (service?: string) => {
    const title = service ? `找「${s.name}」：${service}` : `找「${s.name}」帮个忙`;
    nav(`/s/community/new?kind=help&help_kind=errand&studio=${s.id}&title=${encodeURIComponent(title)}`);
  };
  return (
    <div className="r-page op-page op-detail" style={tint(color)}>
      <NavBar title={s.name} />
      <div className="r-scroll">
        <header className="op-cover">
          <Icon className="op-cover-mark" size={150} strokeWidth={1} aria-hidden />
          <span className="op-field on-cover">
            <Icon size={13} strokeWidth={2.2} />
            {s.field_name}
          </span>
          {s.pinned && <PinnedMark />}
        </header>
        <section className="op-card op-id">
          <Avatar person={s.owner} size={64} />
          <h1>{s.name}</h1>
          <p>
            {s.owner.nickname} · {s.owner.where}
          </p>
          {s.tags.length > 0 && (
            <div className="op-tags center">
              {s.tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
          <div className="op-id-stats">
            <div>
              <b>{s.done}</b>
              <span>帮过邻居</span>
            </div>
            <div>
              <b>{s.days || '–'}</b>
              <span>上线天数</span>
            </div>
            <div>
              <b>{s.services.length}</b>
              <span>样拿手活</span>
            </div>
          </div>
        </section>

        {s.mine && <MineBanner s={s} onEdit={() => nav(`${OPC}/join`)} />}

        <section className="op-card">
          <h2 className="op-h">关于我</h2>
          <p className="op-intro">{s.intro}</p>
          {s.available && (
            <p className="op-when">
              <Clock3 size={15} />
              有空的时间：{s.available}
            </p>
          )}
        </section>

        <section className="op-card">
          <h2 className="op-h">会做的活</h2>
          <ul className="op-services">
            {s.services.map((sv) => (
              <li key={sv.name}>
                <div>
                  <b>{sv.name}</b>
                  <span>{sv.price || '价格面议'}</span>
                </div>
                {!s.mine && (
                  <button className="op-chip-btn" onClick={() => ask(sv.name)}>
                    找 TA
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
        <p className="op-note">发了需求会告诉 TA，在平台私信里谈好，钱线下结。平台不经手，也不显示双方手机号。</p>
      </div>
      {!s.mine && (
        <div className="op-bar">
          <button className="op-primary" onClick={() => ask()}>
            <MessageSquarePlus size={19} />找 TA 帮忙
          </button>
        </div>
      )}
    </div>
  );
}

function MineBanner({ s, onEdit }: { s: MyStudio; onEdit: () => void }) {
  const look = {
    approved: { icon: BadgeCheck, text: '已上线，邻居能看到你的主页' },
    pending: { icon: Clock3, text: '审核中，社区运营看过后会发消息给你' },
    rejected: { icon: XCircle, text: `没通过：${s.reject_reason}` },
  }[s.status];
  return (
    <section className={`op-card op-mine st-${s.status}`}>
      <look.icon size={20} />
      <p>{look.text}</p>
      <button className="op-chip-btn" onClick={onEdit}>
        <PencilLine size={14} />
        {s.status === 'rejected' ? '去修改' : '改主页'}
      </button>
      {s.status === 'approved' && (
        <small>
          <CalendarDays size={12} />
          改了主页要重新审核，审核期间先不展示
        </small>
      )}
    </section>
  );
}
