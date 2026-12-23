import { LayoutDashboard } from 'lucide-react';
import type { PageDef } from '../../nav';
import Dashboard from './Dashboard';

export const page: PageDef = {
  path: '/',
  label: '经营概览',
  icon: LayoutDashboard,
  roles: ['owner', 'clerk'],
  group: '',
  order: 10,
  component: Dashboard,
};
