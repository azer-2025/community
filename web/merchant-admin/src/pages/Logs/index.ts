import { ScrollText } from 'lucide-react';
import type { PageDef } from '../../nav';
import Logs from './Logs';

export const page: PageDef = {
  path: '/logs',
  label: '操作日志',
  icon: ScrollText,
  roles: ['owner'],
  group: '系统',
  order: 10,
  component: Logs,
};
