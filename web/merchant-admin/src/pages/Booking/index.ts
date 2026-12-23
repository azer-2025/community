import { Ticket } from 'lucide-react';
import type { PageDef } from '../../nav';
import Booking from './Booking';

export const page: PageDef = {
  path: '/booking',
  label: '到店排队',
  icon: Ticket,
  roles: ['owner', 'clerk'],
  group: '服务',
  order: 10,
  component: Booking,
};
