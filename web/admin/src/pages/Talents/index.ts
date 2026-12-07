import { Wrench } from 'lucide-react';
import type { PageDef } from '../../nav';
import Talents from './Talents';

export const page: PageDef = {
  path: '/talents',
  label: '达人审核',
  icon: Wrench,
  roles: ['manager'],
  group: '居民服务',
  order: 24,
  component: Talents,
};
