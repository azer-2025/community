import { Headset } from 'lucide-react';
import type { PageDef } from '../../nav';
import Handoffs from './Handoffs';

export const page: PageDef = {
  path: '/handoffs',
  label: '人工坐席',
  icon: Headset,
  color: '#af52de',
  roles: ['cs'],
  group: '居民服务',
  order: 10,
  component: Handoffs,
  badge: 'handoffs',
  home: ['cs'],
};
