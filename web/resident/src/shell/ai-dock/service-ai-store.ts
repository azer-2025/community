import type { AiToolAction } from '../../demo/ai-elements/AiElements';

export interface ServiceAiMeta {
  key: string;
  name: string;
  basePath: string;
  placeholder: string;
  /** 页面底部已有固定双按钮/缴费栏，悬浮 AI 框自动抬高避让 */
  liftAboveDock?: boolean;
}

export interface ServiceAiMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  reasoning?: string;
  thinkingSec?: number;
  steps?: { label: string; done: boolean }[];
  actions?: AiToolAction[];
}

export interface ServiceAiSession {
  id: string;
  convId: number | null;
  serviceKey: string;
  serviceName: string;
  path: string;
  title: string;
  updatedAt: number;
  messages: ServiceAiMsg[];
}

const STORAGE_KEY = 'hys_service_ai_projects_v1';
export const SERVICE_AI_EVENT = 'hys:service-ai-action';

export type ServiceAiAction =
  | { type: 'open'; sessionId: string }
  | { type: 'new'; serviceKey: string }
  | { type: 'updated' };

let pendingServiceAiAction: ServiceAiAction | null = null;

export function emitServiceAiAction(action: ServiceAiAction) {
  if (action.type !== 'updated') pendingServiceAiAction = action;
  window.dispatchEvent(new CustomEvent<ServiceAiAction>(SERVICE_AI_EVENT, { detail: action }));
}

export function consumePendingServiceAiAction(): ServiceAiAction | null {
  const next = pendingServiceAiAction;
  pendingServiceAiAction = null;
  return next;
}

const SERVICES: { prefix: string; meta: ServiceAiMeta }[] = [
  {
    prefix: '/s/bills',
    meta: {
      key: 'bills',
      name: '生活缴费',
      basePath: '/s/bills/',
      placeholder: '问生活缴费助手…',
      liftAboveDock: true,
    },
  },
  {
    prefix: '/demo/tickets',
    meta: { key: 'tickets', name: '报事报修', basePath: '/demo/tickets', placeholder: '问报事报修助手…' },
  },
  {
    prefix: '/demo/parcels',
    meta: { key: 'parcels', name: '快递代收', basePath: '/demo/parcels', placeholder: '问快递代收助手…' },
  },
  {
    prefix: '/demo/inbox',
    meta: { key: 'inbox', name: '消息中心', basePath: '/demo/inbox/', placeholder: '问消息助手…' },
  },
  {
    prefix: '/s/ledger',
    meta: { key: 'ledger', name: '生活记账', basePath: '/s/ledger/', placeholder: '记一笔或查本月账单…' },
  },
  {
    prefix: '/s/family-plan',
    meta: { key: 'family-plan', name: '家庭规划', basePath: '/s/family-plan/', placeholder: '说一句帮你填家庭规划…' },
  },
  {
    prefix: '/s/memoir',
    meta: { key: 'memoir', name: '家族回忆录', basePath: '/s/memoir/', placeholder: '问回忆录整理助手…' },
  },
  {
    prefix: '/s/medication',
    meta: {
      key: 'medication',
      name: '用药提醒',
      basePath: '/s/medication/',
      placeholder: '问用药提醒或打卡…',
      liftAboveDock: true,
    },
  },
  {
    prefix: '/s/report',
    meta: {
      key: 'report',
      name: '报告解读',
      basePath: '/s/report/',
      placeholder: '问这份体检报告…',
      liftAboveDock: true,
    },
  },
  {
    prefix: '/s/chronic',
    meta: {
      key: 'chronic',
      name: '慢病管理',
      basePath: '/s/chronic/',
      placeholder: '问血压血糖记录…',
      liftAboveDock: true,
    },
  },
  {
    prefix: '/s/health-archive',
    meta: { key: 'health-archive', name: '健康档案', basePath: '/s/health-archive/', placeholder: '问健康档案助手…' },
  },
  {
    prefix: '/s/recipes',
    meta: { key: 'recipes', name: '智能菜谱', basePath: '/s/recipes/', placeholder: '今天想吃什么？问菜谱助手…' },
  },
  {
    prefix: '/s/gov',
    meta: { key: 'gov', name: '社区政务', basePath: '/s/gov/notices', placeholder: '问社区公告与政策…' },
  },
  {
    prefix: '/s/complaints',
    meta: { key: 'complaints', name: '投诉建议', basePath: '/s/complaints/', placeholder: '说一句帮你提建议…' },
  },
  {
    prefix: '/s/life',
    meta: { key: 'life', name: '上门服务', basePath: '/s/life/', placeholder: '问保洁维修上门服务…' },
  },
  {
    prefix: '/s/shops',
    meta: { key: 'shops', name: '社区团购', basePath: '/s/shops/', placeholder: '问周边好店与团购…' },
  },
  {
    prefix: '/s/community',
    meta: { key: 'community', name: '邻里社区', basePath: '/s/community/', placeholder: '问邻里动态与活动…' },
  },
  {
    prefix: '/s/painting',
    meta: { key: 'painting', name: 'AI 绘画', basePath: '/s/painting/', placeholder: '问绘画灵感与提示词…' },
  },
  {
    prefix: '/s/study',
    meta: { key: 'study', name: '学习辅导', basePath: '/s/study/', placeholder: '问学习辅导助手…' },
  },
  {
    prefix: '/s/writing',
    meta: { key: 'writing', name: 'AI 写作', basePath: '/s/writing/', placeholder: '问写作润色助手…' },
  },
  {
    prefix: '/s/mind',
    meta: { key: 'mind', name: '心理陪伴', basePath: '/s/mind/', placeholder: '聊聊此刻的心情…' },
  },
  {
    prefix: '/s/jobs',
    meta: { key: 'jobs', name: '就业帮扶', basePath: '/s/jobs/', placeholder: '问岗位与简历助手…' },
  },
  {
    prefix: '/s/rehab',
    meta: { key: 'rehab', name: '康复指导', basePath: '/s/rehab/', placeholder: '问康复训练计划…' },
  },
  {
    prefix: '/s/vault',
    meta: { key: 'vault', name: '隐私账本', basePath: '/s/vault/ledger', placeholder: '问隐私数据与授权…' },
  },
  {
    prefix: '/s/album/',
    meta: { key: 'album', name: 'AI 相册', basePath: '/s/album/', placeholder: '告诉我想找的照片…' },
  },
];

/** 判断当前路径是否显示全局底部 AI 框，并返回对应服务项目元信息 */
export function resolveServiceAiMeta(pathname: string): ServiceAiMeta | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  // 首页 5 Tab、AI 相册主首页（自带 AlbumVoiceBox）、原生全屏对话页、全屏成书阅读器、登录/绑定/紧急页不重复显示
  if (
    p === '/' ||
    p === '/demo' ||
    p === '/demo/svc' ||
    p === '/demo/community' ||
    p === '/demo/opc' ||
    p === '/demo/mine' ||
    p === '/s/album' ||
    (p.startsWith('/s/health') && !p.startsWith('/s/health-archive')) ||
    p.startsWith('/s/companion') ||
    p.startsWith('/s/ai') ||
    p.startsWith('/s/bind') ||
    p.startsWith('/demo/account') ||
    p.startsWith('/demo/elder/duty') ||
    p.startsWith('/s/vault/emergency') ||
    /^\/s\/memoir\/book\/[^/]+\/preview/.test(p)
  ) {
    return null;
  }

  for (const item of SERVICES) {
    if (pathname.startsWith(item.prefix)) {
      // 报告详情页底部有固定「问 AI 医生 | 保存报告单」双按钮，抬高避让；列表页不需要抬高
      if (item.meta.key === 'report' && !/^\/s\/report\/r\//.test(p)) {
        return { ...item.meta, liftAboveDock: false };
      }
      return item.meta;
    }
  }
  return null;
}

export function listAllServiceAiSessions(): ServiceAiSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? (arr as ServiceAiSession[]).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      : [];
  } catch {
    return [];
  }
}

export function saveServiceAiSession(session: ServiceAiSession) {
  const all = listAllServiceAiSessions().filter((s) => s.id !== session.id);
  const next = [session, ...all].slice(0, 60);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 忽略存储限制
  }
  emitServiceAiAction({ type: 'updated' });
}

export function deleteServiceAiSession(id: string) {
  const next = listAllServiceAiSessions().filter((s) => s.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  emitServiceAiAction({ type: 'updated' });
}

export function newServiceSessionId(): string {
  return `sa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
