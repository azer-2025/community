import { ChevronRight, Film, Gift, Printer, Smile } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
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
        ) : !meta || !works ? (
          <Loading />
        ) : (
          <>
            <QuotaCard quota={meta.quota} />
            <div className="dr-feats">
              <Link to="avatar" className="dr-feat">
                <span className="dr-feat-ic avatar">
                  <Smile size={26} strokeWidth={1.8} />
                </span>
                <b>卡通头像</b>
                <small>一张照片变卡通</small>
              </Link>
              <Link to="card" className="dr-feat">
                <span className="dr-feat-ic card">
                  <Gift size={26} strokeWidth={1.8} />
                </span>
                <b>节日贺卡</b>
                <small>照片 + 祝福语</small>
              </Link>
              <Link to="animate" className="dr-feat">
                <span className="dr-feat-ic animate">
                  <Film size={26} strokeWidth={1.8} />
                </span>
                <b>画作变动画</b>
                <small>孩子的画动起来</small>
              </Link>
              <Link to="prints" className="dr-feat">
                <span className="dr-feat-ic print">
                  <Printer size={26} strokeWidth={1.8} />
                </span>
                <b>冲印</b>
                <small>印成照片、贺卡</small>
              </Link>
            </div>
            <div className="dr-sec">
              <h2 className="r-sec-title">我的作品</h2>
              {works.total > 0 && (
                <Link to="works" className="dr-more">
                  全部 {works.total}
                  <ChevronRight size={18} />
                </Link>
              )}
            </div>
            {works.items.length ? (
              <div className="dr-grid">
                {works.items.map((w) => (
                  <WorkThumb key={w.id} work={w} />
                ))}
              </div>
            ) : (
              <p className="dr-empty">还没有作品，先做一张卡通头像试试</p>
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
