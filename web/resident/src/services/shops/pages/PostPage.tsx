import { Sparkles, Store } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getPost, markClick, postText } from '../api';
import { BASE } from './Home';

/**
 * 一条商户内容的全文（B5-52）：标题、配图、正文、话题；抖音脚本按镜头列出台词。打开记一次点击（B5-53），
 * 推给我的也标成已打开。都是 AI 写、商户确认过的，标「AI 生成」（docs/rules/ai_label.md）。
 */
export default function PostPage() {
  const id = Number(useParams().id);
  const [post, reload, error] = useLoad(() => getPost(id), [id]);
  useEffect(() => {
    markClick(id).catch((e: unknown) => console.warn('点击统计没记上', e));
  }, [id]);
  return (
    <div className="r-page sh-page">
      <NavBar title={post?.store ?? '店铺动态'} />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!post && !error && <Loading />}
        {post && (
          <article className="sh-article">
            {post.title && <h1>{post.title}</h1>}
            {post.images.length > 0 && (
              <div className="sh-article-imgs">
                {post.images.map((img) => (
                  <figure key={img.id}>
                    <img src={img.url} alt="" />
                    <figcaption>AI 生成</figcaption>
                  </figure>
                ))}
              </div>
            )}
            {post.shots.length > 0 ? (
              <ol className="sh-article-shots">
                {post.shots.map((s) => (
                  <li key={s.no}>{s.line}</li>
                ))}
              </ol>
            ) : (
              <p className="sh-article-body">{postText(post)}</p>
            )}
            {post.tags.length > 0 && (
              <p className="sh-article-tags">
                {post.tags.map((t) => (
                  <span key={t}>#{t}</span>
                ))}
              </p>
            )}
            {post.ai_generated && (
              <p className="sh-article-ai">
                <Sparkles size={13} />
                内容由 AI 生成，商家确认后发布
              </p>
            )}
            <Link className="r-btn sh-article-go" to={`${BASE}/store/${post.store_id}`}>
              <Store size={18} />去{post.store}看看
            </Link>
          </article>
        )}
      </div>
    </div>
  );
}
