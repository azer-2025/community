import { Check } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { type Activity, getActivity, signupActivity } from '../api';
import { KIND_LOOK, lookOf, spanText, tint, whenText } from '../parts';

const STATE_TEXT: Record<Activity['state'], string> = {
  open: '招募中',
  full: '已报满',
  ongoing: '进行中',
  ended: '已结束',
  cancelled: '已取消',
};

/** 志愿活动详情：时间、地点、要几人已报几人、能得几小时、介绍和组织人；报名 / 取消。 */
export default function VolunteerDetail() {
  const { id = '' } = useParams();
  const [loaded, reload, error] = useLoad(() => getActivity(id), [id]);
  const [fresh, setFresh] = useState<Activity>();
  const a = fresh ?? loaded;
  return (
    <div className="r-page gv-page">
      <NavBar title="志愿活动" />
      <div className="r-scroll gv-scroll gv-has-actions">
        {error ? <ErrorState message={error} onRetry={reload} /> : !a ? <DetailSkeleton /> : <Body a={a} />}
      </div>
      {a && <Actions a={a} onChange={setFresh} />}
    </div>
  );
}

function Body({ a }: { a: Activity }) {
  const look = lookOf(KIND_LOOK, a.kind);
  const pct = a.need ? Math.min(100, Math.round((a.signed / a.need) * 100)) : 0;
  return (
    <>
      <section className="gv-vd-hero" style={tint(look.color)}>
        <Emoji e={look.emoji} size={34} tile={64} color={look.color} />
        <div>
          <small>
            {a.kind_name} · {STATE_TEXT[a.state]}
          </small>
          <h1>{a.title}</h1>
          {a.mine && (
            <em className="gv-vc-mine">
              <Check size={12} strokeWidth={3} />
              {a.state === 'ended' ? (a.absent ? '报了名，记为没到' : `参加过，记了 ${a.hours} 小时`) : '我报了'}
            </em>
          )}
        </div>
      </section>
      <div className="gv-card gv-facts">
        <div>
          <Emoji e="🕘" size={18} />
          <span>
            {whenText(a.start_at)} · {spanText(a.start_at, a.end_at)}
          </span>
        </div>
        <div>
          <Emoji e="📍" size={18} />
          <span>{a.place}</span>
        </div>
        <div>
          <Emoji e="⏱️" size={18} />
          <span>完成后记 {a.hours} 小时志愿时长</span>
        </div>
        <div>
          <Emoji e="👥" size={18} />
          <span className="gv-vd-seat">
            要 {a.need} 人，已报 {a.signed} 人
            <i style={{ '--p': `${pct}%` } as CSSProperties} />
          </span>
        </div>
        {a.organizer && (
          <div>
            <Emoji e="🏢" size={18} />
            <span>
              {a.organizer}
              {a.contact && ` · ${a.contact}`}
            </span>
          </div>
        )}
      </div>
      {a.intro && (
        <div className="gv-card">
          <h2 className="gv-card-h">做些什么</h2>
          <p className="gv-article-body">{a.intro}</p>
        </div>
      )}
    </>
  );
}

function Actions({ a, onChange }: { a: Activity; onChange: (a: Activity) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = (on: boolean) => {
    setBusy(true);
    signupActivity(a.id, on)
      .then((x) => {
        onChange(x);
        toast(on ? '报上名了，记得准时到' : '已取消报名');
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };
  if (a.state === 'ended' || a.state === 'cancelled' || a.state === 'ongoing') return null;
  return (
    <div className="gv-bar">
      {a.mine ? (
        a.can_cancel ? (
          <Button kind="ghost" block loading={busy} onClick={() => act(false)}>
            来不了了，取消报名
          </Button>
        ) : (
          <p className="gv-bar-note">快开始了，来不了请联系组织人</p>
        )
      ) : a.state === 'full' ? (
        <Button block disabled>
          已报满
        </Button>
      ) : (
        <Button block loading={busy} onClick={() => act(true)}>
          我来参加
        </Button>
      )}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Skeleton>
      <section className="gv-vd-hero">
        <Sk w={64} h={64} r={20} />
        <div style={{ flex: 1 }}>
          <SkText widths={[90, '80%']} size={16} gap={10} />
        </div>
      </section>
      <div className="gv-card gv-facts">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Sk w={18} h={18} r={5} />
            <Sk w={i % 2 ? '50%' : '70%'} h={14} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
