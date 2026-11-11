import { Bell } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 消息（D-119 站内信）：各服务用 notify.send 发给居民的站内信都在这里看。儿童模式不显示（儿童令牌调不了站内信接口）。 */
export const service: ServiceDef = {
  name: '消息',
  icon: Bell,
  color: '#3370ff',
  group: 'community',
  order: 5,
  load: () => import('./routes'),
};
