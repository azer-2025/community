import { WalletCards } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 生活记账（D-131）：拍小票，月度分析与节省建议
export const service: ServiceDef = {
  name: '生活记账',
  icon: WalletCards,
  color: '#e8833a',
  group: 'family',
  order: 60,
  load: () => import('./routes'),
};
