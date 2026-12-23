import { api } from '../api/client';

/** 支付（A2-45～A2-47，backend/app/routers/payments.py）。下单由各业务自己的接口做，这里只管付钱、查状态。 */

export interface Payment {
  no: string;
  subject: string;
  amount_fen: number;
  channel: string;
  channel_name: string;
  status: 'unpaid' | 'paid' | 'closed' | 'refunded';
  status_name: string;
  expires_at: string;
  paid_at: string | null;
  /** 怎么付：模拟支付给确认地址 mock_pay；微信支付给 Native/H5 下单地址 */
  prepay?: {
    channel: string;
    mock_pay?: string;
    native_url?: string;
    h5_url?: string;
    query_url?: string;
  };
}

export const getPayment = (no: string) => api<Payment>(`/api/payments/${no}`);

/** 模拟收银台的「确认支付」（只在测试环境）：中台按真实回调的路子记账 */
export const mockPay = (path: string) => api<Payment>(path, { method: 'POST' });

/** 微信 Native 扫码下单 */
export const wechatNativePay = (path: string) =>
  api<{ code_url: string; qr_svg?: string; order_no: string }>(path, { method: 'POST' });

/** 微信 H5 支付下单（手机浏览器拉起微信） */
export const wechatH5Pay = (path: string) =>
  api<{ h5_url: string; order_no: string }>(path, { method: 'POST' });

export const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));
