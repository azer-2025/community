import { AudioLines } from 'lucide-react';
import type { ServiceDef } from '../../services';

// AI 办公助手（A2-60、A2-61 会议录音转写；纪要、公文、周报、PPT 后面做）
export const service: ServiceDef = {
  name: '办公助手',
  icon: AudioLines,
  color: '#6b5bd1',
  group: 'work',
  order: 20,
  load: () => import('./routes'),
};
