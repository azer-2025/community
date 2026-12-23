import { CalendarClock } from 'lucide-react';
import type { PageDef } from '../../nav';
import Schedule from './Schedule';

export const page: PageDef = {
  path: '/schedule',
  label: '服务档期',
  icon: CalendarClock,
  roles: ['owner'],
  group: '服务',
  order: 20,
  component: Schedule,
};
