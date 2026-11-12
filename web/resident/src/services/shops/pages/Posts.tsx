import { Sparkles } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { markSeen, type Post, postLines } from '../api';
import { BASE } from './Home';

/** 几条商户内容露出来了：记一次浏览（B5-53）。记不上不影响居民看，失败只在控制台留一句 */
export function useSeen(posts: Post[] | null | undefined) {
  const sent = useRef('');
  useEffect(() => {
    const ids = (posts ?? []).map((p) => p.id);
    const key = ids.join(',');
    if (!ids.length || key === sent.current) return;
    sent.current = key;
    markSeen(ids).catch((e: unknown) => console.warn('浏览统计没记上', e));
  }, [posts]);
}

const ago = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? '今天' : days === 1 ? '昨天' : `${days} 天前`;
};

/** 一条商户内容的卡片：有图放图，标题或第一句，店名、几天前、「AI 生成」 */
export function PostCard({ post, compact = false }: { post: Post; compact?: boolean }) {
  const text = post.title || postLines(post);
  return (
    <Link className={`sh-post${compact ? ' compact' : ''}`} to={`${BASE}/post/${post.id}`}>
      {post.images[0] && <img src={post.images[0].url} alt="" />}
      <span className="sh-post-tx">
        <b>{text}</b>
        <small>
          {!compact && <span>{post.store}</span>}
          <span>{ago(post.published_at)}</span>
          {post.ai_generated && (
            <em>
              <Sparkles size={11} />
              AI 生成
            </em>
          )}
          {post.pushed_at && !post.opened && <i className="sh-post-dot" title="没看过" />}
        </small>
      </span>
    </Link>
  );
}
