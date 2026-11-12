// AI 绘画冲印订单（B3-36、B4-64）：冲印商、驿站员在后台推进（backend/app/routers/drawing.py 的 /api/drawing/admin/prints）

import type { Role } from './auth';

export type PrintStatus = 'paid' | 'accepted' | 'printed' | 'arrived' | 'picked';

export interface AdminPrint {
  id: number;
  work_id: number;
  work_kind: string;
  work_name: string;
  /** 作品缩略图临时链接 */
  thumb: string | null;
  size: string;
  size_name: string;
  qty: number;
  amount_fen: number;
  status: PrintStatus;
  status_name: string;
  pickup_code: string;
  created_at: string;
  paid_at: string | null;
  /** 冲印商接单（B4-64） */
  accepted_at: string | null;
  printed_at: string | null;
  arrived_at: string | null;
  picked_at: string | null;
  /** 下一步：谁来点、按钮上的字；已取件为空 */
  next: { status: PrintStatus; role: Role; label: string } | null;
  resident: { name: string; phone_tail: string; house: string };
}

export interface AdminPrintPage {
  total: number;
  page: number;
  size: number;
  counts: Record<PrintStatus, number>;
  statuses: Record<PrintStatus, string>;
  items: AdminPrint[];
}
