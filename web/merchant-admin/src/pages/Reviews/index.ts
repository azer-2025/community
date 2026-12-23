import { MessageSquareText } from 'lucide-react';
import type { PageDef } from '../../nav';
import Reviews from './Reviews';

export const page: PageDef = {
  path: '/reviews',
  label: '售后评价',
  icon: MessageSquareText,
  roles: ['owner', 'clerk'],
  group: '订单',
  order: 20,
  component: Reviews,
};
