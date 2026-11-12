import { Dumbbell } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 健身教练（A，D-133）：问卷排 4 周计划、每天打卡、拍照纠正动作、社区场馆
export const service: ServiceDef = {
  name: '健身教练',
  icon: Dumbbell,
  color: '#e8590c',
  group: 'family',
  order: 70,
  load: () => import('./routes'),
};
