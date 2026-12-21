import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { getMeta, listWorks } from '../api';
import { QuotaCard, WorkThumb } from '../parts';

const RECENT = 6;

/** 绘画首页：本月次数、功能入口、最近的作品。 */
export default function Home() {
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [works, reloadWorks, worksError] = useLoad(() => listWorks('', 1, RECENT));
  const error = metaError || worksError;
  return (
    <div className="r-page">
      <NavBar title="AI 绘画" />
      <div className="r-scroll">
        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              reloadMeta();
              reloadWorks();
            }}
          />
        ) : (
          <>
            {meta ? <QuotaCard quota={meta.quota} /> : <QuotaSkeleton />}
            {meta && !Object.values(meta.kinds).some((kind) => kind.ready) && (
              <p className="dr-tip" role="status">生成服务暂未配置，仍可查看已完成的作品。</p>
            )}
            <div className="dr-feats">
              <Link to="avatar" className="dr-feat">
                <Emoji e="😊" size={26} tile={48} color="#3370ff" />
                <b>卡通头像</b>
                <small>{meta?.kinds.avatar.ready === false ? '生成未开通' : '一张照片变卡通'}</small>
              </Link>
              <Link to="card" className="dr-feat">
                <Emoji e="🎁" size={26} tile={48} color="#ff9500" />
                <b>节日贺卡</b>
                <small>{meta?.kinds.card.ready === false ? '生成未开通' : '照片 + 祝福语'}</small>
              </Link>
              <Link to="animate" className="dr-feat">
                <Emoji e="🎬" size={26} tile={48} color="#6e45d8" />
                <b>画作变动画</b>
                <small>{meta?.kinds.animate.ready === false ? '生成未开通' : '孩子的画动起来'}</small>
              </Link>
              <Link to="prints" className="dr-feat">
                <Emoji e="🖨️" size={26} tile={48} color="#34c759" />
                <b>冲印</b>
                <small>印成照片、贺卡</small>
              </Link>
            </div>
            <div className="dr-sec">
              <h2 className="r-sec-title">我的作品</h2>
              {!!works?.total && (
                <Link to="works" className="dr-more">
                  全部 {works.total}
                  <ChevronRight size={18} />
                </Link>
              )}
            </div>
            {!works ? (
              <RecentSkeleton />
            ) : works.items.length ? (
              <div className="dr-grid">
                {works.items.map((w) => (
                  <WorkThumb key={w.id} work={w} />
                ))}
              </div>
            ) : (
              <p className="dr-empty">
                {meta?.kinds.avatar.ready ? '还没有作品，先做一张卡通头像试试' : '还没有作品'}
              </p>
            )}
            <p className="dr-note">
              照片只用来生成这次的作品，不用来训练模型；原照片 30 天后自动删除，作品保存 1 年。作品上都带「AI
              生成」标识，保存、分享、冲印出来也带着。
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** 本月次数还没回来：左边的说明照常，右边「还剩 x / y 次 · 几号恢复」一条灰 */
function QuotaSkeleton() {
  return (
    <Skeleton className="r-card dr-quota">
      <span>本月免费次数</span>
      <Sk w={196} h={19} />
    </Skeleton>
  );
}

/** 最近的作品还没回来：和作品宫格一样三列，两行六张方图 */
function RecentSkeleton() {
  return (
    <Skeleton className="dr-grid">
      {[...'123456'].map((k) => (
        <Sk key={k} w="100%" r={12} className="dr-sk-square" />
      ))}
    </Skeleton>
  );
}
