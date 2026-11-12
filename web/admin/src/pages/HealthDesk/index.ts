import { Stethoscope } from 'lucide-react';
import type { PageDef } from '../../nav';
import HealthDesk from './HealthDesk';

export const page: PageDef = {
  path: '/health-desk',
  label: '问诊预约',
  icon: Stethoscope,
  roles: ['clinic'],
  group: '银发守护',
  order: 60,
  component: HealthDesk,
  home: ['clinic'],
};
