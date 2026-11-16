import { ShoppingBasket } from 'lucide-react';
import type { ServiceDef } from '../../services';

/** 社区优选（A，D-146）：每日优选（今天订明天自提）、产地溯源、拼团接龙、节日礼盒。不接线上支付，取货时付。 */
export const service: ServiceDef = {
  name: '社区优选',
  icon: ShoppingBasket,
  color: '#ff8a3d',
  group: 'community',
  order: 30,
  load: () => import('./routes'),
};
