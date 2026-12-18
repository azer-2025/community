import { api } from '../../api/client';
import type { Payment } from '../../pay/api';

/** 物业缴费 · 居民端（backend/app/routers/bills.py 的 /api/bills/mine，D-137）。金额一律是分。 */

export const BASE = '/s/bills';

export interface Bill {
  id: number;
  house: string;
  fee_type: string;
  /** 「2026年10–12月」 */
  period: string;
  amount_fen: number;
  /** 物业前台已经收了的 */
  counter_paid_fen: number;
  /** 还要缴的（已缴是 0） */
  due_fen: number;
  due_date: string;
  status: 'unpaid' | 'paid';
  status_name: string;
  paid_via: 'online' | 'counter' | null;
  paid_via_name: string;
  paid_at: string | null;
  /** 怎么算的，如「89.6㎡ × 1.80 元/㎡·月 × 3 个月」 */
  calc: string;
  /** 线上缴的：电子收据（缴费单）编号 */
  receipt_id: number | null;
}

export interface MyBills {
  house: string;
  summary: { unpaid: number; unpaid_fen: number; next_due: string | null };
  items: Bill[];
}

export interface BillPayment {
  id: number;
  house: string;
  payer: string;
  amount_fen: number;
  status: 'unpaid' | 'paid' | 'closed';
  status_name: string;
  pay_no: string;
  receipt_no: string | null;
  receipt_title: string;
  receipt_note: string;
  created_at: string;
  paid_at: string | null;
  items: { bill_id: number; fee_type: string; period: string; amount_fen: number; calc: string; applied: boolean }[];
  /** 还没付的：接着付 */
  pay?: Payment;
}

export const getBills = (status = '') => api<MyBills>(`/api/bills/mine${status ? `?status=${status}` : ''}`);
export const getBill = (id: string) => api<Bill>(`/api/bills/mine/bill/${id}`);
/** 合并缴费：只传勾了哪几笔，金额中台算 */
export const startPay = (bill_ids: number[]) =>
  api<{ payment: BillPayment; pay: Payment }>('/api/bills/mine/pay', { method: 'POST', json: { bill_ids } });
export const getPayments = (query = '') => api<BillPayment[]>(`/api/bills/mine/payments${query}`);

export async function downloadPayments(query: string): Promise<void> {
  const response = await fetch(`/api/bills/mine/payments/export${query}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('报表下载失败，请重试');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = '生活缴费报表.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const getPayment = (id: string | number) => api<BillPayment>(`/api/bills/mine/payments/${id}`);

/** 分 → 「1,234.56」 */
export const money = (fen: number) =>
  (fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 「2026-11-30」 → 「11月30日」 */
export const md = (day: string) => {
  const [, m, d] = day.split('-').map(Number);
  return `${m}月${d}日`;
};

export const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('zh-CN', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '';
