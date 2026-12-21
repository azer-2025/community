import { Camera, ChevronRight, FileText, Keyboard, Lock, PenLine } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad, useTitle } from '../../../components';
import { useKidsClock } from '../../../kids/KidsClock';
import { KidsExitSheet } from '../../../kids/KidsWorkspace';
import '../../../kids/kids-profile.css';
import { kidsHome } from '../api';
import { fmt } from './parts';

/** 儿童模式 1:1 苹果极简风作文批改首页（与成长伙伴同一视觉体系） */
export default function Home() {
  useTitle('作文批改');
  const { status } = useKidsClock();
  const [data, reload, error] = useLoad(kidsHome);
  const [exitOpen, setExitOpen] = useState(false);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <HomeSkeleton />;

  const leftMin = status ? Math.max(0, Math.ceil(status.left_seconds / 60)) : 60;
  const lowTime = status ? leftMin <= 5 : false;
  const doneScores = data.reviews
    .filter((r) => r.status === 'done' && r.score != null && r.score > 0)
    .map((r) => r.score as number);
  const bestScore = doneScores.length ? Math.max(...doneScores) : null;

  return (
    <div className="r-page kw-page kw-profile-page es-page">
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
            <div className="kw-hub-badge is-warm" aria-hidden="true">
              <PenLine size={33} strokeWidth={1.85} />
            </div>
            <h1 className="kw-prof-name">作文批改</h1>
            <p className="kw-prof-sub">逐段点评 · 找错别字 · 给参考范文</p>
            <div className="kw-prof-pills">
              <Link to="/s/essay/new?by=photo" className="kw-prof-pill is-primary">
                <Camera size={15} strokeWidth={2.1} />
                拍作文
              </Link>
              <Link to="/s/essay/new?by=text" className="kw-prof-pill">
                <Keyboard size={15} strokeWidth={2} />
                直接输入
              </Link>
            </div>
          </section>

          {/* 三列核心指标栏 */}
          <section className="kw-prof-stats kw-prof-in" style={{ '--i': 1 } as CSSProperties} aria-label="作文批改概览">
            <div className={`kw-prof-stat${lowTime ? ' is-low' : ''}`}>
              <small>剩余时长</small>
              <strong>{leftMin} 分钟</strong>
            </div>
            <div className="kw-prof-stat">
              <small>已批作文</small>
              <strong>{data.reviews.length} 篇</strong>
            </div>
            <div className="kw-prof-stat">
              <small>最高分</small>
              <strong>{bestScore != null ? `${bestScore} 分` : '--'}</strong>
            </div>
          </section>

          {/* 统一柔灰圆角分组列表卡：批改记录（1:1 对齐成长伙伴） */}
          <section className="kw-prof-in" style={{ '--i': 2 } as CSSProperties} aria-label="批改记录">
            <div className="kw-hub-sec-head">
              <h2>批改记录</h2>
              <span>最多拍 {data.limits.pages} 页</span>
            </div>
            {data.reviews.length === 0 ? (
              <div className="kw-hub-empty">还没有批改过作文，拍一篇试试吧。</div>
            ) : (
              <div className="kw-prof-group">
                {data.reviews.map((r) => (
                  <Link key={r.id} to={`/s/essay/r/${r.id}`} className="kw-prof-row">
                    <span className="kw-prof-row-ico kw-score-tile" aria-hidden="true">
                      {r.status === 'done' ? <b>{r.score}</b> : <FileText size={18} strokeWidth={1.9} />}
                    </span>
                    <span className="kw-prof-row-body">
                      <b>《{r.title}》</b>
                      <small>
                        {fmt(r.created_at)} · {r.grade} · {r.size} 字
                        {r.status === 'failed' ? ' · 没批完' : r.status !== 'done' ? ' · 批改中' : ''}
                      </small>
                    </span>
                    <ChevronRight size={17} className="kw-prof-row-chev" />
                  </Link>
                ))}
              </div>
            )}
          </section>

          <p className="kw-hub-footnote kw-prof-in" style={{ '--i': 3 } as CSSProperties}>
            老师只帮你改不替你写 · 自己写满 {data.limits.text_min} 字即可提交批改
          </p>
        </div>
      </div>

      <KidsExitSheet open={exitOpen} onClose={() => setExitOpen(false)} />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="r-page kw-page kw-profile-page es-page">
      <div className="r-scroll">
        <div className="kw-prof-wrap">
          <div className="kw-prof-topbar" />
          <Skeleton className="kw-prof-hero">
            <Sk w={84} h={84} r={999} />
            <div style={{ marginTop: 14 }}>
              <Sk w={110} h={26} r={8} />
            </div>
            <div style={{ marginTop: 8 }}>
              <Sk w={172} h={14} r={6} />
            </div>
          </Skeleton>
          <Skeleton>
            <Sk w="100%" h={74} r={24} />
          </Skeleton>
          <Skeleton>
            <Sk w="100%" h={180} r={26} />
          </Skeleton>
        </div>
      </div>
    </div>
  );
}
