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
  events?: { at: string; actor: string; action: string; note: string; photos: TicketPhoto[] }[];
}

/** 工单照片（D-129）：缩略图、大图都是临时链接，30 分钟后失效，重新打开工单拿新的 */
export interface TicketPhoto {
  id: number;
  thumb: string;
  url: string;
  width: number;
  height: number;
}
