import type { SkillId } from './skillset';

/**
 * 首页输入框上方的快捷按钮（D-217）：点了替店长说一句话，和自己打字一样交给 AI 店长智能体去查、去写，不再按固定话术回。
 * label 是按钮上的字，text 是替店长说的话，skill 关了按钮就不出现。
 */
export const SUGGESTIONS = [
  { icon: 'megaphone', label: '写营销文案', skill: 'marketing', text: '帮我写一条朋友圈文案，推一下卖得最好的' },
  { icon: 'bag', label: '看新订单', skill: 'orders', text: '现在有几单还没接？' },
  { icon: 'chart', label: '分析接单', skill: 'analysis', text: '分析一下今天的接单' },
  { icon: 'file', label: '生成日报', skill: 'report', text: '昨天的经营日报' },
  { icon: 'reply', label: '回复差评', skill: 'reviews', text: '有没回复的差评吗，帮我回一下' },
  { icon: 'box', label: '补货建议', skill: 'stock', text: '该补什么货了' },
] as const satisfies readonly { icon: string; label: string; skill: SkillId; text: string }[];
