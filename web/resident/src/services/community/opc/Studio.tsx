import { BadgeCheck, CalendarDays, Clock3, Lock, MessageSquarePlus, PencilLine, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText } from '../../../components';
import { getStudio, type MyStudio, type StudioPhoto, type Studio as StudioT } from '../opc-api';
import { CertMark, lookOf, PhotoWall, PinnedMark, SCOPE_EMOJI, StudioMark, tint } from './look';
import { OPC } from './Pane';
import { Viewer } from './Viewer';

type Shown = (StudioT & { mine: false }) | (MyStudio & { mine: true });

/**
 * 手艺人主页：分类色的头图、头像（本人照片或分类 emoji 方块）、招牌名、手艺人、帮过几次、从业几年、简介、服务范围、
 * 有空的时间、作品照片墙（点开看大图）、会做的活和价格；社区推荐的标「推荐」，审过证书的标「已核验证书」（D-149）。
 * 邻居点「找 TA 帮忙」发一条需求（标题带上招牌名和活儿），发出去后给手艺人发消息，他点「我来接」就在私信里谈，
 * 双方都看不到手机号（D-140）。自己的主页能看审核状态、去改。
 */
export default function Studio() {
  const id = Number(useParams().id);
  const [s, setS] = useState<Shown>();
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<{ photos: StudioPhoto[]; at: number }>();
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
  if (!s) return <StudioSkeleton />;

  const { emoji, color } = lookOf(s.field);
  const ask = (service?: string) => {
    const title = service ? `找「${s.name}」：${service}` : `找「${s.name}」帮个忙`;
    nav(`/s/community/new?kind=help&help_kind=errand&studio=${s.id}&title=${encodeURIComponent(title)}`);
  };
  return (
    <div className="r-page op-page op-detail" style={tint(color)}>
      <NavBar title={s.name} />
      <div className="r-scroll">
        <header className="op-cover">
          <span className="op-field on-cover">
            <Emoji e={emoji} size={14} />
            {s.field_name}
          </span>
          {s.pinned && <PinnedMark />}
        </header>
        <section className="op-card op-id">
          <StudioMark field={s.field} size={76} card photo={s.avatar?.thumb} />
          <h1>{s.name}</h1>
          <p>
            {s.owner.nickname} · {s.owner.where}
          </p>
          {(s.tags.length > 0 || s.cert) && (
            <div className="op-tags center">
              {s.cert && <CertMark />}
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
              <b>{s.years || '–'}</b>
              <span>年从业</span>
            </div>
            <div>
              <b>{s.days || '–'}</b>
              <span>上线天数</span>
            </div>
          </div>
        </section>

        {s.mine && <MineBanner s={s} onEdit={() => nav(`${OPC}/join`)} />}

        <section className="op-card">
          <h2 className="op-h">关于我</h2>
          <p className="op-intro">{s.intro}</p>
          {s.scope_names.length > 0 && (
            <div className="op-scopes">
              <span>服务方式</span>
              {s.scopes.map((k, i) => (
                <b key={k}>
                  <Emoji e={SCOPE_EMOJI[k] ?? '✨'} size={14} />
                  {s.scope_names[i]}
                </b>
              ))}
            </div>
          )}
          {s.available && (
            <p className="op-when">
              <Clock3 size={15} />
              有空的时间：{s.available}
            </p>
          )}
        </section>

        {s.works.length > 0 && (
          <section className="op-card">
            <div className="op-h-row">
              <h2 className="op-h">作品</h2>
              <small>{s.works.length} 张，点开看大图</small>
            </div>
            <PhotoWall photos={s.works} onOpen={(at) => setViewing({ photos: s.works, at })} />
          </section>
        )}

        {s.mine && s.certs.length > 0 && (
          <section className="op-card">
            <div className="op-h-row">
              <h2 className="op-h">资质证书</h2>
              <small className="op-private">
                <Lock size={11} />
                只有你和社区运营能看
              </small>
            </div>
            <PhotoWall photos={s.certs} onOpen={(at) => setViewing({ photos: s.certs, at })} />
          </section>
        )}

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
      {viewing && <Viewer photos={viewing.photos} start={viewing.at} onClose={() => setViewing(undefined)} />}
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
          只删照片、调作品顺序不用重新审核；改了别的要重新审核，审核期间先不展示
        </small>
      )}
    </section>
  );
}

/** 手艺人主页的骨架：头图色带（分类没回来先是浅灰）、压在头图上的身份卡（头像、招牌名、昵称楼栋、标签、三个数字）、
 * 「关于我」两行简介、「会做的活」三行（活儿名 + 价格 + 「找 TA」）、最底一段说明；底栏「找 TA 帮忙」先占着位置 */
function StudioSkeleton() {
  return (
    <div className="r-page op-page op-detail">
      <NavBar title="手艺人" />
      <Skeleton className="r-scroll op-skel">
        <header className="op-cover sk-cover">
          <Sk w={80} h={24} style={{ background: 'rgba(255,255,255,0.7)' }} />
        </header>
        <section className="op-card op-id">
          <Sk w={76} h={76} r={24} className="sk-av" />
          <Sk w={150} h={22} style={{ marginTop: 17 }} />
          <Sk w={120} h={13} style={{ marginTop: 12 }} />
          <div className="op-tags center" style={{ marginTop: 13 }}>
            <Sk w={64} h={24} r={8} />
            <Sk w={76} h={24} r={8} />
          </div>
          <div className="op-id-stats">
            {[0, 1, 2].map((i) => (
              <div key={i} style={{ alignItems: 'center', gap: 2 }}>
                <Sk w={28} h={22} r={6} style={{ margin: '3px 0' }} />
                <Sk w={48} h={11} style={{ margin: '3px 0' }} />
              </div>
            ))}
          </div>
        </section>
        <section className="op-card">
          <h2 className="op-h">关于我</h2>
          <SkText widths={['96%', '64%']} size={15} gap={11} style={{ marginTop: 16 }} />
        </section>
        <section className="op-card">
          <h2 className="op-h">会做的活</h2>
          <ul className="op-services">
            {[0, 1, 2].map((i) => (
              <li key={i}>
                <div>
                  <Sk w={[110, 80, 96][i]} h={16} style={{ margin: '3px 0' }} />
                  <Sk w={54} h={13} style={{ margin: '3.5px 0' }} />
                </div>
                <Sk w={58} h={32} />
              </li>
            ))}
          </ul>
        </section>
        <SkText widths={['90%', '60%']} size={11} gap={8} style={{ margin: '16px 24px 0' }} />
      </Skeleton>
      <div className="op-bar">
        <Sk w="100%" h={50} />
      </div>
    </div>
  );
}
