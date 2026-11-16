import { ReceiptText } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '物业缴费',
  icon: ReceiptText,
  color: '#0a9e7d',
  group: 'family',
  order: 40,
  load: () => import('./routes'),
};
