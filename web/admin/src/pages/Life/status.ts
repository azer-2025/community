import type { ProviderStatus } from '../../api/life';
import type { Tone } from '../../components';

export const STATUS_TONE: Record<ProviderStatus, Tone> = {
  待审核: 'orange',
  合作中: 'green',
  暂停: 'gray',
  终止: 'red',
};
