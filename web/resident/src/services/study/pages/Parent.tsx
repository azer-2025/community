import { BarChart3, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import '../../bills/bills.css';
import '../../../kids/kids-apple.css';
import { useSession } from '../../../shell/session';
import { type Child, getChildren, startKidsMode } from '../api';

/** 家长看到的成长伙伴（B2-52）：是什么、孩子的档案、在这台手机上开启儿童模式。 */
export default function Parent() {
  const [data, reload, error] = useLoad(getChildren);
  return (
    <div className="r-page bl-page kd-apple">
      <BillsHeader title="成长伙伴" />
      <div className="r-scroll">
        <div className="st-hero">
          <Emoji e="🎒" size={30} tile={56} color="#fff" />
          <h2>陪孩子做作业，讲思路不给答案</h2>
          <p>孩子拍下不会的题，成长伙伴一步一步提问引导，让孩子自己想出来。</p>
        </div>
        <ul className="st-points">
          <li>
            <Emoji e="📱" size={19} />
            在孩子用的手机上开启儿童模式，首页只剩成长伙伴，别的服务都进不去
          </li>
          <li>
            <Emoji e="⏰" size={19} />
            每天能用多久由您定，晚上 10 点到早上 6 点不能用
          </li>
          <li>
            <Emoji e="🛡️" size={19} />
            只聊学习，不问孩子的姓名、学校、住址；题目照片 7 天后自动删除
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
              <p className="st-empty">还没有给孩子建档案。建好后就能在这台手机上开启儿童模式。</p>
            )}
            {data.children.map((c) => (
              <ChildCard key={c.id} child={c} />
            ))}
            <Link to="/s/study/new" className="r-btn ghost block st-add">
              <Plus size={18} />
              给孩子建档案
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function ChildCard({ child }: { child: Child }) {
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
      navigate('/', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <div className="r-card st-child">
      <div className="st-child-head">
        <span className="st-avatar">{child.nickname.slice(0, 1)}</span>
        <div>
          <strong>{child.nickname}</strong>
          <small>
            {child.grade} · 每天 {child.daily_minutes} 分钟
          </small>
        </div>
      </div>
      <Link to={`/s/study/child/${child.id}`} className="r-btn block st-look">
        <BarChart3 size={18} />
        看看学习情况
      </Link>
      {asking ? (
        <div className="st-confirm">
          <p>
            <Emoji e="🔒" size={17} />
            开启后，这台手机只能用成长伙伴，您的账号会从这台手机上退出。退出儿童模式要收您手机上的验证码。
          </p>
          <div className="st-confirm-btns">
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

/** 孩子档案还没回来：「孩子」标题照常，一张孩子卡（头像、称呼、年级时长、两个整行按钮），底下建档案按钮照常 */
function ParentSkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">孩子</h3>
      <div className="r-card st-child">
        <div className="st-child-head">
          <Sk w={44} h={44} className="st-sk-blue" />
          <span className="st-sk-col">
            <Sk w={64} h={17} />
            <Sk w={150} h={13} />
          </span>
        </div>
        <Sk w="100%" h={44} r={12} className="st-sk-blue" />
        <Sk w="100%" h={44} r={12} />
      </div>
      <Link to="/s/study/new" className="r-btn ghost block st-add">
        <Plus size={18} />
        给孩子建档案
      </Link>
    </Skeleton>
  );
}
