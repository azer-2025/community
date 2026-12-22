import { House } from 'lucide-react';
import { HouseReview } from '../../components/PropertyBoard';
import type { PageDef } from '../../nav';
export const page: PageDef = {
  path: '/review-houses',
  label: '房屋认证',
  icon: House,
  roles: ['manager'],
  group: '居民服务',
  order: 47,
  component: HouseReview,
};
