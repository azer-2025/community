import { ChevronRight, Mic, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, Pill, Sk, Skeleton, SkText, useLoad, useTitle, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { TimeLeft, useKidsClock } from '../../../kids/KidsClock';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { kidsHome, type Practice, startPractice } from '../api';

/** 儿童模式下的口语陪练首页：选级别、选一课场景开始练；最近的练习。 */
export default function Home() {
  useTitle('口语陪练');
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [level, setLevel] = useState('');
  const [data, reload, error] = useLoad(() => kidsHome(level), [level]);
  const [busy, setBusy] = useState(0);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <HomeSkeleton />;

  const start = async (sceneId: number) => {
    setBusy(sceneId);
    try {
      const p = await startPractice(sceneId);
      navigate(`/s/speaking/p/${p.id}`);
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      setBusy(0);
    }
  };

  return (
    <div className="r-page sp-page">
      <div className="r-scroll">
        <div className="kd-kid-head">
          <span className="sp-hello">
            <Mic size={30} strokeWidth={1.8} />
          </span>
          <h2>Hi，{data.nickname}！今天练哪一课？</h2>
          <p>选一个场景，和英语老师演一段对话</p>
          <TimeLeft />
        </div>
        <KidsSwitch current="speaking" />

        <h3 className="r-sec-title">我的级别</h3>
        <div className="kd-chips sp-levels">
          {data.levels.map((l) => (
            <button
              key={l}
              type="button"
              className={`kd-chip ${l === data.level ? 'on' : ''}`}
              onClick={() => setLevel(l)}
            >
              {l}
            </button>
          ))}
        </div>

        <h3 className="r-sec-title">场景课</h3>
        {data.scenes.length === 0 && <p className="kd-empty">这个级别的课还在准备中，换个级别看看吧。</p>}
        <div className="sp-scenes">
          {data.scenes.map((s) => (
            <button
              key={s.id}
              type="button"
              className="sp-scene kd-rise"
              onClick={() => start(s.id)}
              disabled={busy !== 0}
              aria-busy={busy === s.id || undefined}
            >
              <span className="sp-scene-top">
                <strong>{s.title}</strong>
                {s.best != null && <Pill tone="green">最高 {s.best} 分</Pill>}
              </span>
              <em>{s.title_en}</em>
              <small>{s.goal}</small>
              <span className="sp-scene-go">
                {busy === s.id ? <span className="r-spinner" /> : <Sparkles size={15} />}
                {s.times ? `练过 ${s.times} 次，再练一次` : '开始练'}
              </span>
            </button>
          ))}
        </div>

        {data.recent.length > 0 && (
          <>
            <h3 className="r-sec-title">最近练习</h3>
            <div className="kd-list">
              {data.recent.map((p) => (
                <RecentRow key={p.id} p={p} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function RecentRow({ p }: { p: Practice }) {
  return (
    <Link to={`/s/speaking/p/${p.id}`} className="r-card kd-row">
      <span className="kd-row-main">
        <strong>{p.scene.title}</strong>
        <small>
          {p.level} · 说了 {p.said} 句 · {p.status === 'going' ? '还没练完' : p.band}
        </small>
      </span>
      {p.score != null ? (
        <span className="kd-score">
          {p.score}
          <small>分</small>
        </span>
      ) : (
        <Pill tone="blue">接着练</Pill>
      )}
      <ChevronRight size={18} />
    </Link>
  );
}

/** 口语首页：麦克风圈、说明、切换照常显示；招呼语、级别一排、场景课两列四张卡（中文名、英文名、两行目标、开始练）画成灰块 */
function HomeSkeleton() {
  return (
    <div className="r-page sp-page">
      <div className="r-scroll">
        <div className="kd-kid-head">
          <span className="sp-hello">
            <Mic size={30} strokeWidth={1.8} />
          </span>
          <Skeleton className="sp-sk-hello">
            <Sk w="70%" h={21} r={6} />
          </Skeleton>
          <p>选一个场景，和英语老师演一段对话</p>
          <TimeLeft />
        </div>
        <KidsSwitch current="speaking" />
        <h3 className="r-sec-title">我的级别</h3>
        <Skeleton className="kd-chips sp-levels">
          {[72, 72, 72, 72, 72, 72, 56].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
            <Sk key={i} w={w} h={36} r={18} />
          ))}
        </Skeleton>
        <h3 className="r-sec-title">场景课</h3>
        <Skeleton className="sp-scenes">
          {['44%', '36%', '40%', '32%'].map((w) => (
            <div key={w} className="sp-scene">
              <span className="sp-scene-top">
                <Sk w={w} h={17} r={6} style={{ margin: '4px 0' }} />
                <Sk w={64} h={22} r={11} />
              </span>
              <Sk w="72%" h={13} style={{ marginTop: 3 }} />
              <SkText widths={['96%', '64%']} size={12} gap={8} style={{ width: '100%', marginTop: 5 }} />
              <SkText widths={['90%', '20%']} size={13} gap={8} style={{ width: '100%', marginTop: 12 }} />
            </div>
          ))}
        </Skeleton>
      </div>
    </div>
  );
}
