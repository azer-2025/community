import { House } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 绑定房屋（A3-12～A3-16，D-127）：手机号验证码 + 逐级选房，和物业台账核对；首页不放入口，从「我的」和没绑定时的引导进来。 */
export const service: ServiceDef = {
  name: '绑定房屋',
  icon: House,
  color: '#3370ff',
  group: 'community',
  order: 90,
  load: () => import('./routes'),
};
