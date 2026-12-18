import { ChevronRight, Lock, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../components';
import { BillsHeader } from '../services/bills/BillsUi';
import '../services/bills/bills.css';
import './kids-apple.css';
import { useSession } from '../shell/session';
import { type KidChild, myChildren, startKidsMode } from './api';

interface Props {
  title: string;
  /** 服务入口，开启儿童模式后回到这里 */
  home: string;
  icon: ReactNode;
  headline: string;
  intro: string;
  points: { icon: ReactNode; text: string }[];
  /** 「看记录」按钮的字和地址 */
  recordsLabel: string;
  recordsPath: (childId: number) => string;
}

/**
 * 家长（不在儿童模式）打开儿童服务看到的页面（D-135）：服务是什么、档案里的孩子、看孩子的记录、
 * 在这台手机上开启儿童模式（和成长伙伴同一个儿童令牌，docs/rules/children.md「开启与退出」）。
 */
export function ParentHome(p: Props) {
  const [data, reload, error] = useLoad(myChildren);
  return (
    <div className="r-page bl-page kd-apple">
      <BillsHeader title={p.title} />
      <div className="r-scroll">
        <div className="kd-hero">
          {p.icon}
          <h2>{p.headline}</h2>
          <p>{p.intro}</p>
        </div>
        <ul className="kd-points">
          {p.points.map((x) => (
            <li key={x.text}>
              {x.icon}
              {x.text}
            </li>
          ))}
          <li>
            <Emoji e="📱" size={19} />
            孩子在儿童模式下使用，和成长伙伴共用每天的时长；您在这里看孩子的记录
          </li>
        </ul>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ParentSkeleton />
        ) : (
          <>
            <h3 className="r-sec-title">孩子</h3>
            {data.children.length === 0 && (
              <p className="kd-empty">
                还没有给孩子建档案。先在「成长伙伴」里给孩子建档案，就能在这台手机上开启儿童模式。
              </p>
            )}
            {data.children.map((c) => (
              <ChildCard key={c.id} child={c} {...p} />
            ))}
            {data.children.length === 0 && (
              <Link to="/s/study/new" className="r-btn ghost block kd-add">
                <Plus size={18} />
                去成长伙伴建档案
              </Link>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 孩子列表还没回来：「孩子」小标题照常，一张孩子卡（头像、称呼、年级时长、看记录按钮、开启儿童模式按钮） */
function ParentSkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">孩子</h3>
      <div className="r-card kd-child">
        <div className="kd-child-head">
          <Sk w={44} h={44} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Sk w={64} h={17} r={6} />
            <Sk w={128} h={12} />
          </div>
        </div>
        <Sk w="100%" h={46} r={12} />
        <Sk w="100%" h={46} r={12} />
      </div>
    </Skeleton>
  );
}

function ChildCard({ child, home, recordsLabel, recordsPath }: Props & { child: KidChild }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { enterKids } = useSession();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const r = await startKidsMode(child.id);
      enterKids(r.token);
      navigate(home, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <div className="r-card kd-child">
      <div className="kd-child-head">
        <span className="kd-avatar">{child.nickname.slice(0, 1)}</span>
        <div>
          <strong>{child.nickname}</strong>
          <small>
            {child.grade} · 每天 {child.daily_minutes} 分钟
          </small>
        </div>
      </div>
      <Link to={recordsPath(child.id)} className="r-btn block">
        {recordsLabel}
        <ChevronRight size={18} />
      </Link>
      {asking ? (
        <div className="kd-confirm">
          <p>
            <Lock size={16} />
            开启后，这台手机只能用儿童服务，您的账号会从这台手机上退出。退出儿童模式要收您手机上的验证码（在成长伙伴页面最下面）。
          </p>
          <div className="kd-btns">
            <Button kind="ghost" onClick={() => setAsking(false)} disabled={busy}>
              再想想
            </Button>
            <Button onClick={start} loading={busy}>
              确认开启
            </Button>
          </div>
        </div>
      ) : (
        <Button kind="ghost" block onClick={() => setAsking(true)}>
          在这台手机上开启儿童模式
        </Button>
      )}
    </div>
  );
}
