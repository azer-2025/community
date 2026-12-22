import { PackageCheck } from 'lucide-react';
import { ItemReview } from '../../components/PropertyBoard';
import type { PageDef } from '../../nav';
export const page: PageDef = {
  path: '/review-items',
  label: '商品审核',
  icon: PackageCheck,
  roles: ['manager'],
  group: '居民服务',
  order: 48,
  component: ItemReview,
};
