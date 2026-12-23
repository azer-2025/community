import type { PageDef } from '../nav';

const prompts: Record<string, string> = {
  '/station': '筛选滞留快递，建议跟进优先级',
  '/community-reports': '按举报次数整理社区举报和风险',
  '/community-review': '初筛帖子内容风险',
  '/bills': '分析本月物业费收缴率和未收金额',
  '/alerts': '列出未处置告警和跟进优先级',
  '/elders': '查看今天到时未报平安的老人',
  '/handoffs': '总结人工客服会话并草拟回复',
  '/export': '导出本月工作报表',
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
