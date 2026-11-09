import { LayoutGrid } from 'lucide-react';
import type { PageDef } from '../../nav';
import Dashboard from './Dashboard';

export const page: PageDef = {
  path: '/',
  label: '概览',
  icon: LayoutGrid,
  roles: ['manager', 'supervisor', 'duty', 'cs'],
  group: '',
  order: 10,
  component: Dashboard,
};
