import { HeartHandshake } from 'lucide-react';
import type { PageDef } from '../../nav';
import HealthFamily from './HealthFamily';

export const page: PageDef = {
  path: '/health-family',
  label: '签约居民',
  icon: HeartHandshake,
  roles: ['clinic'],
  group: '银发守护',
  order: 62,
  component: HealthFamily,
};
