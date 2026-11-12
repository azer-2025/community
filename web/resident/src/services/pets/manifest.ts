import { PawPrint } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 宠物管家（D-131）：宠物档案、疫苗驱虫提醒、健康问答、附近宠物店和宠物医院
export const service: ServiceDef = {
  name: '宠物管家',
  icon: PawPrint,
  color: '#c2410c',
  group: 'family',
  order: 80,
  load: () => import('./routes'),
};
