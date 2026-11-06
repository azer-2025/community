import { LibraryBig } from 'lucide-react';
import type { ServiceDef } from '../../services';

// 企业知识库（A2-42～A2-44 文档上传、可见范围、解析；分段入库、问答在 A3-41～A3-45）
export const service: ServiceDef = {
  name: '企业知识库',
  icon: LibraryBig,
  color: '#0f7b6c',
  group: 'work',
  order: 10,
  load: () => import('./routes'),
};
