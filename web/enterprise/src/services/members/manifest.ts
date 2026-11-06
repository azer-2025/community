import { Users } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 成员与部门（A2-40）：只给管理员（D-106）
export const service: ServiceDef = {
  name: '成员与部门',
  icon: Users,
  color: '#5856d6',
  group: 'manage',
  order: 20,
  roles: ['admin'],
  load: () => import('./routes'),
};
