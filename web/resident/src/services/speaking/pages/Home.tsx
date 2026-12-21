import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Lock,
  MessageSquare,
  Mic,
  Play,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad, useTitle, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { KidsExitSheet } from '../../../kids/KidsWorkspace';
import '../../../kids/kids-profile.css';
import { BillsSheet } from '../../bills/BillsUi';
import '../../bills/bills.css';
import { kidsHome, startPractice } from '../api';

/** 儿童模式 1:1 苹果极简风口语陪练首页（与成长伙伴同一视觉体系） */
export default function Home() {
  useTitle('口语陪练');
  const toast = useToast();
  const navigate = useNavigate();
  const { status, refresh } = useKidsClock();
  const [level, setLevel] = useState('');
  const [data, reload, error] = useLoad(() => kidsHome(level), [level]);
  const [busy, setBusy] = useState(0);
  const [levelOpen, setLevelOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);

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

  const leftMin = status ? Math.max(0, Math.ceil(status.left_seconds / 60)) : 60;
  const lowTime = status ? leftMin <= 5 : false;
  const levelLabel = data.level;

  const scores = [
    ...data.scenes.map((s) => s.best).filter((n): n is number => n != null),
    ...data.recent.map((p) => p.score).filter((n): n is number => n != null),
  ];
  const bestScore = scores.length ? Math.max(...scores) : null;

  const quickScene = data.scenes.find((s) => !s.times) ?? data.scenes[0];

  return (
    <div className="r-page kw-page kw-profile-page sp-page">
      <div className="r-scroll">
        <div className="kw-prof-wrap">
          {/* 顶部右上角家长锁 */}
          <header className="kw-prof-topbar">
            <button
              type="button"
              className="kw-prof-gear"
              aria-label="家长退出儿童模式"
              title="家长退出儿童模式"
              onClick={() => setExitOpen(true)}
            >
              <Lock size={18} strokeWidth={2} />
            </button>
          </header>

          {/* 居中 Hero（1:1 对齐成长伙伴） */}
          <section className="kw-prof-hero kw-prof-in" style={{ '--i': 0 } as CSSProperties}>
            <div className="kw-hub-badge is-sky" aria-hidden="true">
              <Mic size={34} strokeWidth={1.85} />
            </div>
            <h1 className="kw-prof-name">口语陪练</h1>
            <p className="kw-prof-sub">{levelLabel} · 选一个场景和外教演一段对话</p>
            <div className="kw-prof-pills">
              <button
                type="button"
                className="kw-prof-pill is-primary"
                disabled={!quickScene || busy !== 0}
                onClick={() => quickScene && void start(quickScene.id)}
              >
                <Play size={14} strokeWidth={2.2} />
                {busy ? '准备中…' : '一键开练'}
              </button>
              <button type="button" className="kw-prof-pill" onClick={() => setLevelOpen(true)}>
                <span>{levelLabel}</span>
                <ChevronDown size={14} strokeWidth={2.2} />
              </button>
            </div>
          </section>

          {/* 三列核心指标栏 */}
          <section className="kw-prof-stats kw-prof-in" style={{ '--i': 1 } as CSSProperties} aria-label="口语练习概览">
            <div className={`kw-prof-stat${lowTime ? ' is-low' : ''}`}>
              <small>剩余时长</small>
              <strong>{leftMin} 分钟</strong>
            </div>
            <div className="kw-prof-stat">
              <small>场景课</small>
              <strong>{data.scenes.length} 课</strong>
            </div>
            <div className="kw-prof-stat">
              <small>最高分</small>
              <strong>{bestScore != null ? `${bestScore} 分` : '--'}</strong>
            </div>
          </section>

          {/* 双列紧凑苹果风场景课 Bento 网格 */}
          <section className="kw-prof-in" style={{ '--i': 2 } as CSSProperties} aria-label="场景课">
            <div className="kw-hub-sec-head">
              <h2>场景课</h2>
              <span>{levelLabel}</span>
            </div>
            {data.scenes.length === 0 ? (
              <div className="kw-hub-empty">这个级别的课还在准备中，点上方切换级别看看吧。</div>
            ) : (
              <div className="kw-sp-grid">
                {data.scenes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="kw-sp-card"
                    disabled={busy !== 0}
                    aria-busy={busy === s.id || undefined}
                    onClick={() => void start(s.id)}
                  >
                    <div className="kw-sp-card-top">
                      <span className="kw-sp-card-ico" aria-hidden="true">
                        <MessageSquare size={17} strokeWidth={2} />
                      </span>
                      {s.best != null ? (
                        <span className="kw-sp-score">{s.best}分</span>
                      ) : (
                        <ArrowUpRight size={15} className="kw-sp-arrow" aria-hidden="true" />
                      )}
                    </div>
                    <strong className="kw-sp-title">{s.title}</strong>
                    <span className="kw-sp-en">{s.title_en}</span>
                    <small className="kw-sp-goal">
                      {busy === s.id ? '正在进入…' : s.times ? `已练 ${s.times} 次` : s.goal}
                    </small>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 统一柔灰圆角分组卡：最近练习 */}
          {data.recent.length > 0 && (
            <section className="kw-prof-in" style={{ '--i': 3 } as CSSProperties} aria-label="最近练习">
              <div className="kw-hub-sec-head">
                <h2>最近练习</h2>
                <span>{data.recent.length} 条</span>
              </div>
              <div className="kw-prof-group">
                {data.recent.map((p) => (
                  <Link key={p.id} to={`/s/speaking/p/${p.id}`} className="kw-prof-row">
                    <span className="kw-prof-row-ico kw-score-tile" aria-hidden="true">
                      {p.score != null ? <b>{p.score}</b> : <Sparkles size={18} strokeWidth={2} />}
                    </span>
                    <span className="kw-prof-row-body">
                      <b>{p.scene.title}</b>
                      <small>
                        {p.level} · 说了 {p.said} 句 · {p.status === 'going' ? '接着练' : p.band}
                      </small>
                    </span>
                    <ChevronRight size={17} className="kw-prof-row-chev" />
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 苹果风格级别选择抽屉 */}
      <BillsSheet open={levelOpen} title="选择口语级别" subtitle="按年级匹配合适难度的英语场景" onClose={() => setLevelOpen(false)}>
        <div className="kw-level-list">
          {data.levels.map((lv) => {
            const on = lv === data.level;
            return (
              <button
                key={lv}
                type="button"
                className={`kw-level-row${on ? ' is-on' : ''}`}
                onClick={() => {
                  setLevel(lv);
                  setLevelOpen(false);
                }}
              >
                <span>{lv}</span>
                {on && <Check size={17} strokeWidth={2.4} />}
              </button>
            );
          })}
        </div>
      </BillsSheet>

      <KidsExitSheet open={exitOpen} onClose={() => setExitOpen(false)} />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="r-page kw-page kw-profile-page sp-page">
      <div className="r-scroll">
        <div className="kw-prof-wrap">
          <div className="kw-prof-topbar" />
          <Skeleton className="kw-prof-hero">
            <Sk w={84} h={84} r={999} />
            <div style={{ marginTop: 14 }}>
              <Sk w={110} h={26} r={8} />
            </div>
            <div style={{ marginTop: 8 }}>
              <Sk w={168} h={14} r={6} />
            </div>
          </Skeleton>
          <Skeleton>
            <Sk w="100%" h={74} r={24} />
          </Skeleton>
          <Skeleton className="kw-sp-grid">
            <Sk w="100%" h={124} r={22} />
            <Sk w="100%" h={124} r={22} />
          </Skeleton>
        </div>
      </div>
    </div>
  );
}
