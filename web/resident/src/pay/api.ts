import { api } from '../api/client';

/** 支付（A2-45～A2-47，backend/app/routers/payments.py）。下单由各业务自己的接口做，这里只管付钱、查状态。 */

export interface Payment {
  no: string;
  subject: string;
  amount_fen: number;
  channel: string;
  channel_name: string;
  status: 'unpaid' | 'paid' | 'closed' | 'refunded' | 'review';
  status_name: string;
  expires_at: string;
  paid_at: string | null;
  /** 模拟支付给确认地址。微信支付由 App 点击付款时再取预下单参数。 */
  prepay?: { channel: string; mock_pay?: string };
}

export const getPayment = (no: string) => api<Payment>(`/api/payments/${no}`);

export interface WechatAppParams {
  appId: string;
  partnerId: string;
  prepayId: string;
  packageValue: string;
  nonceStr: string;
  timeStamp: string;
  sign: string;
}

export const wechatAppPrepay = (no: string) =>
  api<WechatAppParams>(`/api/payments/${no}/app-prepay`, { method: 'POST' });

export const refreshWechatPayment = (no: string) => api<Payment>(`/api/payments/${no}/refresh`, { method: 'POST' });

/** 模拟收银台的「确认支付」（只在测试环境）：中台按真实回调的路子记账 */
export const mockPay = (path: string) => api<Payment>(path, { method: 'POST' });

export const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));
