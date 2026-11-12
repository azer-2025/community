import { ReceiptText } from 'lucide-react';
import type { PageDef } from '../../nav';
import Bills from './Bills';

export const page: PageDef = {
  path: '/bills',
  label: '账单与收缴',
  icon: ReceiptText,
  roles: ['finance'],
  group: '缴费',
  order: 10,
  component: Bills,
  home: ['finance'],
};
