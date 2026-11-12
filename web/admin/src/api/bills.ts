/** 物业缴费 · 后台（A2-58、A2-59，D-130）：backend/app/routers/bills.py */

export interface BillMeta {
  fee_types: string[];
  status: Record<string, string>;
  paid_via: Record<string, string>;
  import_max_mb: number;
}

export interface Bill {
  id: number;
  house_id: number;
  house: string;
  fee_type: string;
  period: string;
  amount: string;
  amount_fen: number;
  counter_paid_fen: number;
  due_fen: number;
  due_date: string;
  status: 'unpaid' | 'paid';
  paid_via: 'online' | 'counter' | null;
  paid_at: string | null;
  calc: string;
}

export interface BillPage {
  summary: { unpaid: number; unpaid_fen: number; paid: number; houses: number };
  total: number;
  items: Bill[];
  buildings: { id: number; name: string }[];
}

export interface BillImportRow {
  line: number;
  house: string;
  fee_type: string;
  period: string;
  amount: string;
  paid: string;
  due_date: string | null;
  status: 'add' | 'update' | 'skip' | 'error';
  errors: string[];
  notes: string[];
}

interface Counts {
  total: number;
  added: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface BillPreview extends Counts {
  file: string;
  digest: string;
  houses: number;
  rows: BillImportRow[];
}

export interface BillImportRecord extends Counts {
  id: number;
  filename: string;
  staff: string;
  created_at: string;
  problems: { line: number; house: string; reasons: string[] }[];
}
