import { HardHat } from 'lucide-react';
import type { PageDef } from '../../nav';
import Workers from './Workers';

export const page: PageDef = {
  path: '/workers',
  label: '师傅与排班',
  icon: HardHat,
  color: '#007aff',
  roles: ['supervisor', 'manager'],
  group: '报修',
  order: 20,
  component: Workers,
};
