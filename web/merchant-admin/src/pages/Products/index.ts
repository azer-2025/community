import { Package } from 'lucide-react';
import type { PageDef } from '../../nav';
import Products from './Products';

export const page: PageDef = {
  path: '/products',
  label: '商品库存',
  icon: Package,
  roles: ['owner'],
  group: '商品',
  order: 10,
  component: Products,
};
