// 师傅（师傅端，B）

export interface Worker {
  id: number;
  name: string;
  phone: string;
  skills: string[];
  area: string;
  shift_days: string;
  on_duty: boolean;
  open_tickets: number;
}
