import type { PolicyStatus } from '../../api/policy';
import type { Tone } from '../../components';

export const STATUS_TONE: Record<PolicyStatus, Tone> = { 草稿: 'gray', 待核对: 'orange', 上架: 'green', 下架: 'red' };
