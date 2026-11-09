import type { PageDef } from '../nav';

/** AI 助手欢迎页「可以这样问」：按页面登记，只给当前账号能看的页面出示例，最多 4 条 */
const BY_PAGE: Record<string, string> = {
  '/tickets': '今天还有哪些工单超时没处理？',
  '/alerts': '最近 24 小时的告警都处理完了吗？',
  '/elders': '哪些独居老人这两天没报平安？',
  '/handoffs': '现在有几位居民在等人工客服？',
  '/workers': '明天哪些师傅在岗？',
  '/station': '今天还有多少件快递没取？',
  '/grid': '这周还有哪些户没走访？',
  '/merchants': '有几家商户在等审核？',
  '/': '帮我总结一下这周的报修情况',
};

export function suggestionsFor(pages: PageDef[]): string[] {
  return pages.flatMap((p) => (BY_PAGE[p.path] ? [BY_PAGE[p.path]] : [])).slice(0, 4);
}
