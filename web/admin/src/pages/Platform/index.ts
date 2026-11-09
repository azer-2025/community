import { ShieldCheck } from 'lucide-react';
import type { PageDef } from '../../nav';
import Platform from './Platform';

export const page: PageDef = {
  path: '/platform',
  label: '审计与计量',
  icon: ShieldCheck,
  roles: [],
  group: '平台',
  order: 10,
  component: Platform,
};
