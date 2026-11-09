import { Sparkles } from 'lucide-react';
import type { PageDef } from '../../nav';
import Life from './Life';

export const page: PageDef = {
  path: '/life',
  label: '生活服务商',
  icon: Sparkles,
  color: '#30b0c7',
  roles: ['manager'],
  group: '居民服务',
  order: 60,
  component: Life,
};
