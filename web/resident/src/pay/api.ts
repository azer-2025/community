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
  /** 模拟支付提供确认地址；微信支付点击付款后再创建预支付单。 */
  prepay?: { channel: string; mock_pay?: string };
}

export const getPayment = (no: string) => api<Payment>(`/api/payments/${no}`);

export type WechatJsapiParams = {
  appId: string;
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
};

export type WechatAppParams = {
  appId: string;
  partnerId: string;
  prepayId: string;
  packageValue: string;
  nonceStr: string;
  timeStamp: string;
  sign: string;
};

export type WechatOAuth = { code: string; state: string };

type WechatCheckout =
  | { kind: 'authorize'; url: string; state: string }
  | { kind: 'h5'; url: string }
  | { kind: 'native'; code_url: string; qr_svg: string }
  | { kind: 'jsapi'; params: WechatJsapiParams };

const OAUTH_KEY = 'hys-wechat-pay-state';
const H5_KEY = 'hys-wechat-h5-order';

export const checkoutWechat = (no: string, mode: 'jsapi' | 'h5', oauth?: WechatOAuth) =>
  api<WechatCheckout>(`/api/payments/${no}/wechat`, { method: 'POST', json: { mode, ...oauth } });

export const wechatAppPrepay = (no: string) =>
  api<WechatAppParams>(`/api/payments/${no}/app-prepay`, { method: 'POST' });

export const refreshPayment = (no: string) => api<Payment>(`/api/payments/${no}/refresh`, { method: 'POST' });

export function startWechatOAuth(no: string, state: string, url: string) {
  sessionStorage.setItem(OAUTH_KEY, `${state}:${no}`);
  window.location.assign(url);
}

/** 手机浏览器走微信 H5 收银台前记住支付单，回来时恢复查单。 */
export function startWechatH5(no: string, url: string) {
  sessionStorage.setItem(H5_KEY, no);
  window.location.assign(url);
}

export type WechatReturn = {
  h5: boolean;
  /** H5 收银台对应的支付单号（存在本标签页，返回时用来查单）。 */
  no?: string;
  oauth?: { code: string; state: string; no: string };
};

export function takeWechatReturn(): WechatReturn | undefined {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const h5 = url.searchParams.get('wechat_return') === '1';
  const hasOAuth = code !== null || state !== null;
  if (!h5 && !hasOAuth) return;
  for (const key of ['code', 'state', 'wechat_return']) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
  if (!hasOAuth) {
    const no = h5 ? (sessionStorage.getItem(H5_KEY) ?? '') : '';
    if (h5) sessionStorage.removeItem(H5_KEY);
    return { h5, no: no || undefined };
  }

  const expected = sessionStorage.getItem(OAUTH_KEY);
  sessionStorage.removeItem(OAUTH_KEY);
  const [expectedState, no] = expected?.split(':') ?? [];
  return { h5, oauth: code && state && expectedState === state && no ? { code, state, no } : undefined };
}

/** 模拟收银台的「确认支付」（只在测试环境）：中台按真实回调的路子记账 */
export const mockPay = (path: string) => api<Payment>(path, { method: 'POST' });

export const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));
