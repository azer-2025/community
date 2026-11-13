import { HeartPulse } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 慢病管理（A，D-133）：记血压、血糖、心率、体重，异常提醒本人和授权家属，趋势图，家庭医生随访
export const service: ServiceDef = {
  name: '慢病管理',
  icon: HeartPulse,
  color: '#d6455d',
  group: 'elder',
  order: 40,
  load: () => import('./routes'),
};
