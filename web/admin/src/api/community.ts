// 邻里审核（D-118）：被隐藏的帖子、求助（backend/app/routers/community.py 的 /api/community/admin/posts）

export interface HiddenPost {
  id: number;
  kind: 'note' | 'help';
  title: string;
  body: string;
  /** report 举报满了 / image 照片没过 / staff 后台隐藏 */
  hidden: 'report' | 'image' | 'staff';
  author: { id: number; nickname: string; where: string; name: string };
  /** 缩略图临时链接 */
  images: string[];
  /** 举报理由，一条一个 */
  reports: string[];
  created_at: string;
}
