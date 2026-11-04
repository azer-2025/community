import { LayoutGrid } from 'lucide-react';
import type { PageDef } from '../../nav';
import Dashboard from './Dashboard';

export const page: PageDef = {
  path: '/',
  label: '概览',
  icon: LayoutGrid,
  color: '#0f7b6c',
  roles: ['manager', 'supervisor', 'duty', 'cs'],
  group: '',
  order: 10,
  component: Dashboard,
};
