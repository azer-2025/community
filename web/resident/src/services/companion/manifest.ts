import { MessageCircle } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 老人陪伴（D-134）：陪伴聊天、读报、听戏、子女留言；家属看情绪周报
export const service: ServiceDef = {
  name: '老人陪伴',
  icon: MessageCircle,
  color: '#e8833a',
  group: 'elder',
  order: 50,
  load: () => import('./routes'),
};
