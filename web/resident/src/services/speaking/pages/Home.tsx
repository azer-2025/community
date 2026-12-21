import { ChevronRight, Sparkles } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, Pill, Sk, Skeleton, useLoad, useTitle, useToast } from '../../../components';
import { AppleChipGroup } from '../../../components/AppleChipGroup';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { KidsWorkspaceHeader } from '../../../kids/KidsWorkspace';
import { kidsHome, type Practice, startPractice } from '../api';

/** 儿童模式下的口语陪练首页：苹果学习工作台 + 级别胶囊 + 场景课卡 + 最近练习 */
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
    <div className="r-page kw-page sp-page">
      <div className="r-scroll">
        <div className="kw-wrap">
          <KidsWorkspaceHeader
            avatar={data.nickname}
            title={`Hi，${data.nickname}`}
            subtitle="选一个英语场景，和老师演一段对话"
          />

          <KidsSwitch current="speaking" />

          <section className="kw-in" style={{ '--i': 1 } as CSSProperties}>
            <h3 className="kw-sec-title">我的级别</h3>
            <div style={{ marginTop: 8 }}>
              <AppleChipGroup ariaLabel="我的级别" options={data.levels} value={data.level} onChange={setLevel} />
            </div>
          </section>

          <section className="kw-in" style={{ '--i': 2 } as CSSProperties}>
            <h3 className="kw-sec-title">场景课</h3>
            {data.scenes.length === 0 ? (
              <p className="kw-empty" style={{ marginTop: 8 }}>
                这个级别的课还在准备中，换个级别看看吧。
              </p>
            ) : (
              <div className="kw-scenes" style={{ marginTop: 8 }}>
                {data.scenes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="kw-scene"
                    onClick={() => start(s.id)}
                    disabled={busy !== 0}
                    aria-busy={busy === s.id || undefined}
                  >
                    <span className="kw-scene-top">
                      <strong>{s.title}</strong>
                      {s.best != null && <Pill tone="green">最高 {s.best} 分</Pill>}
                    </span>
                    <em>{s.title_en}</em>
                    <small>{s.goal}</small>
                    <span className="kw-scene-go">
                      {busy === s.id ? <span className="r-spinner" /> : <Sparkles size={14} />}
                      {s.times ? `练过 ${s.times} 次 · 再练一次` : '开始练'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {data.recent.length > 0 && (
            <section className="kw-in" style={{ '--i': 3 } as CSSProperties}>
              <h3 className="kw-sec-title">最近练习</h3>
              <div className="kw-list" style={{ marginTop: 8 }}>
                {data.recent.map((p) => (
                  <RecentRow key={p.id} p={p} />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function RecentRow({ p }: { p: Practice }) {
  return (
    <Link to={`/s/speaking/p/${p.id}`} className="kw-row">
      <span className="kw-row-main">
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
        <Pill tone="green">接着练</Pill>
      )}
      <ChevronRight size={18} className="kw-chev" />
    </Link>
  );
}

function HomeSkeleton() {
  return (
    <div className="r-page kw-page sp-page">
      <div className="r-scroll">
        <div className="kw-wrap">
          <Skeleton className="kw-header">
            <div className="kw-head-left">
              <Sk w={42} h={42} r={14} />
              <div className="kw-head-tx" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Sk w={116} h={18} r={6} />
                <Sk w={164} h={12} r={5} />
              </div>
            </div>
            <Sk w={86} h={36} r={999} />
          </Skeleton>
          <KidsSwitch current="speaking" />
          <Skeleton className="kw-chips">
            {[68, 76, 72].map((w) => (
              <Sk key={w} w={w} h={34} r={999} />
            ))}
          </Skeleton>
          <Skeleton className="kw-scenes">
            <Sk w="100%" h={124} r={22} />
            <Sk w="100%" h={124} r={22} />
          </Skeleton>
        </div>
      </div>
    </div>
  );
}
