import { HeartHandshake } from 'lucide-react';
import type { PageDef } from '../../nav';
import Elders from './Elders';

export const page: PageDef = {
  path: '/elders',
  label: '老人与家属',
  icon: HeartHandshake,
  color: '#ff2d55',
  roles: ['manager', 'duty'],
  group: '银发守护',
  order: 20,
  component: Elders,
};
