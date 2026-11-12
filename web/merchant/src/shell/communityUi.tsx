import type { Author } from '../api/community';

/** 头像底色：和居民端邻里社区一样，同一个人（同一家门店）一直同一个颜色 */
const TONES = ['#5b8def', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#2d9cdb', '#e2a400', '#ef6c9c'];

export function Avatar({ a, size = 28 }: { a: Author; size?: number }) {
  return (
    <i
      className="mc-av"
      style={{ width: size, height: size, fontSize: size * 0.46, background: TONES[a.tone % TONES.length] }}
      aria-hidden
    >
      {/^邻居\d*$/.test(a.nickname) ? '邻' : a.nickname.slice(0, 1)}
    </i>
  );
}

/** 「鲜多多生鲜（东门店）」→「东门店」 */
export const shortStore = (name: string) => name.match(/（(.+)）/)?.[1] ?? name;

/** 「刚刚」「5 分钟前」「3 小时前」「昨天」「3 天前」「11月3日」 */
export function ago(at: string): string {
  const d = new Date(at);
  const min = Math.floor((Date.now() - d.getTime()) / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} 小时前`;
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
