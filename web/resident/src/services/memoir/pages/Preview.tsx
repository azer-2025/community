import { Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getPreview } from '../api';

/** 书还没回来：封面页（书名、讲述人、装饰线、落款）+ 目录页（几行章名和字数） */
function PreviewSkeleton() {
  return (
    <Skeleton>
      <article className="mm-page-paper mm-front">
        <small>家族回忆录</small>
        <Sk w={190} h={32} r={8} style={{ margin: '4px 0' }} />
        <Sk w={130} h={16} r={5} style={{ margin: '4px 0' }} />
        <i />
        <span>汉阳澍社区 · 家人整理</span>
      </article>
      <article className="mm-page-paper mm-toc">
        <h2>目录</h2>
        <ol>
          {['46%', '46%', '46%'].map((w, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
            <li key={k}>
              <Sk w={w} h={16} r={5} style={{ margin: '3px 0' }} />
              <Sk w={44} h={13} r={5} style={{ margin: '5px 0' }} />
            </li>
          ))}
        </ol>
      </article>
    </Skeleton>
  );
}

/** 成书预览：封面、目录、每章正文（分段）和配图，像翻一本书。只排写好正文的章节。 */
export default function Preview() {
  const { id = '' } = useParams();
  const [book, reload, error] = useLoad(() => getPreview(id), [id]);
  return (
    <div className="r-page mm-page mm-reader">
      <NavBar
        title="成书预览"
        right={
          book && (
            <Link to={`${BASE}/book/${book.id}/print`} className="mm-icon" aria-label="印制成书">
              <Printer size={20} />
            </Link>
          )
        }
      />
      <div className="r-scroll mm-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <PreviewSkeleton />
        ) : (
          <>
            <article className="mm-page-paper mm-front">
              <small>家族回忆录</small>
              <h1>{book.title}</h1>
              {book.narrator && <p>{book.narrator} 口述</p>}
              <i />
              <span>汉阳澍社区 · 家人整理</span>
            </article>
            {book.pages.length === 0 ? (
              <Empty>还没有写好的章节，先去讲一讲、整理一章</Empty>
            ) : (
              <>
                <article className="mm-page-paper mm-toc">
                  <h2>目录</h2>
                  <ol>
                    {book.pages.map((c, i) => (
                      <li key={c.id}>
                        <span>
                          第{i + 1}章 {c.title}
                        </span>
                        <small>{c.words} 字</small>
                      </li>
                    ))}
                  </ol>
                </article>
                {book.pages.map((c, i) => (
                  <article key={c.id} className="mm-page-paper mm-chap">
                    <small>第{i + 1}章</small>
                    <h2>{c.title}</h2>
                    {c.text
                      .split(/\n+/)
                      .filter((x) => x.trim())
                      .map((para, k) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: 段落没有编号，顺序固定、不增删
                        <p key={k}>{para.trim()}</p>
                      ))}
                    {c.photo_list.length > 0 && (
                      <div className={`mm-plates n${Math.min(c.photo_list.length, 3)}`}>
                        {c.photo_list.map((p) => (
                          <figure key={p.id}>
                            <img src={p.url} alt={p.caption} loading="lazy" />
                            {p.caption && <figcaption>{p.caption}</figcaption>}
                          </figure>
                        ))}
                      </div>
                    )}
                    {c.ai_footer && <p className="mm-ai">{c.ai_footer}</p>}
                  </article>
                ))}
                <div className="mm-row center pad">
                  <Link to={`${BASE}/book/${book.id}/print`} className="r-btn">
                    <Printer size={18} />
                    印制成书
                  </Link>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
