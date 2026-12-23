import type { PageDef } from '../nav';

const prompts: Record<string, string> = {
  '/tickets': '今天有哪些超时工单？',
  '/complaints': '分析待受理投诉并草拟回复',
  '/policies': '解读老年人补贴政策和申请材料',
  '/review-items': '预审待审核商品，列出风险',
  '/review-houses': '核对待审核的房屋认证申请',
  '/talents': '预审达人申请和资质风险',
  '/notices': '起草一份社区读书活动招募通知',
};
export function suggestionsFor(pages: PageDef[], current = '') {
  return pages
    .flatMap((p) => (prompts[p.path] ? [p.path] : []))
    .sort((a, b) => Number(b === current) - Number(a === current))
    .map((p) => prompts[p]);
}
