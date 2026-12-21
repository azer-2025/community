import { WalletCards } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 家庭账本（D-131）：拍小票、导入账单记账，月度分析与节省建议
export const service: ServiceDef = {
  name: '家庭账本',
  icon: WalletCards,
  color: '#e8833a',
  group: 'family',
  order: 60,
  load: () => import('./routes'),
};
