import { Camera, Keyboard } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad, useTitle } from '../../../components';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { KidsWorkspaceHeader } from '../../../kids/KidsWorkspace';
import { kidsHome } from '../api';
import { ReviewRow } from './parts';

/** 儿童模式下的作文批改首页：苹果学习工作台 + 拍作文/直接输入 Bento + 批改记录 */
export default function Home() {
  useTitle('作文批改');
  const [data, reload, error] = useLoad(kidsHome);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <HomeSkeleton />;

  return (
    <div className="r-page kw-page es-page">
      <div className="r-scroll">
        <div className="kw-wrap">
          <KidsWorkspaceHeader
            avatar={data.nickname}
            title={`${data.nickname}的作文批改`}
            subtitle="逐段点评 · 找错别字 · 给参考范文"
          />

          <KidsSwitch current="essay" />

          <div className="kw-bento-grid kw-in" style={{ '--i': 1 } as CSSProperties}>
            <Link to="/s/essay/new?by=photo" className="kw-bento-tile">
              <span className="kw-bento-ico amber" aria-hidden="true">
                <Camera size={20} strokeWidth={2} />
              </span>
              <strong>拍作文</strong>
              <small>最多 {data.limits.pages} 页，一页拍一张</small>
            </Link>
            <Link to="/s/essay/new?by=text" className="kw-bento-tile">
              <span className="kw-bento-ico indigo" aria-hidden="true">
                <Keyboard size={20} strokeWidth={2} />
              </span>
              <strong>直接输入</strong>
              <small>打字或粘贴进来批改</small>
            </Link>
          </div>

          <p className="kw-note-strip kw-in" style={{ '--i': 2 } as CSSProperties}>
            老师只帮你改，不替你写。作文要自己先写完（至少 {data.limits.text_min} 字）再拿来批改。
          </p>

          <section className="kw-in" style={{ '--i': 3 } as CSSProperties}>
            <h3 className="kw-sec-title">批改记录</h3>
            {data.reviews.length === 0 ? (
              <p className="kw-empty" style={{ marginTop: 8 }}>
                还没有批改过作文，拍一篇试试吧。
              </p>
            ) : (
              <div className="kw-list" style={{ marginTop: 8 }}>
                {data.reviews.map((r) => (
                  <ReviewRow key={r.id} r={r} to={`/s/essay/r/${r.id}`} />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="r-page kw-page es-page">
      <div className="r-scroll">
        <div className="kw-wrap">
          <Skeleton className="kw-header">
            <div className="kw-head-left">
              <Sk w={42} h={42} r={14} />
              <div className="kw-head-tx" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Sk w={132} h={18} r={6} />
                <Sk w={150} h={12} r={5} />
              </div>
            </div>
            <Sk w={86} h={36} r={999} />
          </Skeleton>
          <KidsSwitch current="essay" />
          <Skeleton className="kw-bento-grid">
            <Sk w="100%" h={118} r={22} />
            <Sk w="100%" h={118} r={22} />
          </Skeleton>
          <Skeleton className="kw-list">
            <Sk w="100%" h={64} r={18} />
            <Sk w="100%" h={64} r={18} />
          </Skeleton>
        </div>
      </div>
    </div>
  );
}
