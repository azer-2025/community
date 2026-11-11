import { api } from '../../api/client';

/** 中台 backend/app/routers/notify.py：居民的站内信，新的在前。 */
export interface Message {
  id: number;
  /** 哪个功能发的：drawing、parcels、medication…… */
  biz: string;
  title: string;
  body: string;
  /** 点开去哪：站内路径（/s/drawing/prints/3）、http 链接，或空 */
  link: string;
  created_at: string;
  read: boolean;
}

export interface InboxPage {
  items: Message[];
  unread: number;
}

/** 中台一次给 30 条（services/notify.py 的 inbox）；少于这个数说明没有更早的了 */
export const PAGE_SIZE = 30;

export const getInbox = (before?: number) => api<InboxPage>(`/api/notify/inbox${before ? `?before=${before}` : ''}`);

/** 标已读接口返回 204，没有 JSON，不走 api() 的解析 */
export const markRead = (id: number) => api204(`/api/notify/inbox/${id}/read`);
export const markAllRead = () => api204('/api/notify/inbox/read-all');

async function api204(path: string) {
  await api<unknown>(path, { method: 'POST' }).catch((e: Error) => {
    // 204 没有正文，api() 里 res.json() 会抛 SyntaxError：那是成功
    if (e instanceof SyntaxError) return;
    throw e;
  });
}
