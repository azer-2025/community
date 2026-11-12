import { ShieldCheck } from 'lucide-react';
import type { PageDef } from '../../nav';
import CommunityReview from './CommunityReview';

export const page: PageDef = {
  path: '/community-review',
  label: '邻里审核',
  icon: ShieldCheck,
  roles: ['cs'],
  group: '居民服务',
  order: 47,
  component: CommunityReview,
};
