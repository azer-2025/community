import { Coins } from 'lucide-react';
import type { PageDef } from '../../nav';
import Credits from './Credits';

export const page: PageDef = {
  path: '/credits',
  label: 'AI 积分',
  icon: Coins,
  roles: ['owner'],
  group: '系统',
  order: 15,
  component: Credits,
};
