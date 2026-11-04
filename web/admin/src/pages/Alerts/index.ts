import { Siren } from 'lucide-react';
import type { PageDef } from '../../nav';
import Alerts from './Alerts';

export const page: PageDef = {
  path: '/alerts',
  label: '值班告警',
  icon: Siren,
  color: '#ff3b30',
  roles: ['duty', 'manager'],
  group: '银发守护',
  order: 10,
  component: Alerts,
  badge: 'alerts',
  home: ['duty'],
};
