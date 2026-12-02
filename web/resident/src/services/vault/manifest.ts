import { LockKeyhole } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 家庭私档（#194）：一户一密最小急救卡、本地算力拍病历草稿、呼救受控应急调阅与隐私账本。 */
export const service: ServiceDef = {
  name: '家庭私档',
  icon: LockKeyhole,
  color: '#1a4bc8',
  group: 'family',
  order: 15,
  load: () => import('./routes'),
};
