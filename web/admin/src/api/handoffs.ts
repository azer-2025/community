// 人工转接与坐席（B）
import type { Resident } from './houses';

export interface Handoff {
  id: number;
  status: 'waiting' | 'active' | 'closed';
  reason: string;
  created_at: string;
  closed_at: string | null;
  staff: string;
  resident: Resident;
  last_message: string;
  last_at: string | null;
  messages?: { id: number; sender: 'resident' | 'ai' | 'staff' | 'system'; text: string; at: string }[];
}
