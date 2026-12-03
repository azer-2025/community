// 值班告警（值班告警处置，B）
import type { Elder } from './elders';

export interface Alert {
  id: number;
  kind: 'sos' | 'fall' | 'no_checkin';
  status: string;
  created_at: string;
  handled_at: string | null;
  handled_by: string;
  outcome: string;
  note: string;
  ticket_id: number | null;
  elder: Elder;
  events: { at: string; text: string }[];
}
