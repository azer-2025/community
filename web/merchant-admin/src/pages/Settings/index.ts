import { Settings as SettingsIcon } from 'lucide-react';
import type { PageDef } from '../../nav';
import Settings from './Settings';

export const page: PageDef = {
  path: '/settings',
  label: '通知与账号',
  icon: SettingsIcon,
  roles: ['owner', 'clerk'],
  group: '系统',
  order: 20,
  component: Settings,
};
