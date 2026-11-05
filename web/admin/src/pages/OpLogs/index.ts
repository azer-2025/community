import { ScrollText } from 'lucide-react';
import type { PageDef } from '../../nav';
import OpLogs from './OpLogs';

export const page: PageDef = {
  path: '/op-logs',
  label: '操作日志',
  icon: ScrollText,
  color: '#636366',
  roles: [],
  group: '平台',
  order: 30,
  component: OpLogs,
};
