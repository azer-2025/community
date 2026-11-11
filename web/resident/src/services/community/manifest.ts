import { UsersRound } from 'lucide-react';
import type { ServiceDef } from '../../services';

export const service: ServiceDef = {
  name: '邻里',
  icon: UsersRound,
  color: '#ff6b57',
  group: 'community',
  order: 10,
  load: () => import('./routes'),
};
