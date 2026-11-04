// 工单（工单进度与催单，B）

export interface Ticket {
  id: number;
  no: string;
  title: string;
  category: string;
  urgency: 'normal' | 'urgent' | 'critical';
  status: string;
  source: 'ai' | 'manual' | 'alarm';
  house: string;
  house_id: number;
  resident: string;
  resident_phone: string;
  worker: string;
  worker_id: number | null;
  created_at: string;
  assigned_at: string | null;
  due_at: string;
  finished_at: string | null;
  overdue: boolean;
  due_soon: boolean;
  rating: number | null;
  description?: string;
  comment?: string;
  events?: { at: string; actor: string; action: string; note: string; photos: string[] }[];
}
