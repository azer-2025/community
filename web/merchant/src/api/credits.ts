import { api } from './client';

/** 商户 AI 积分（D-248）：余额 = 未过期批次之和，流水 append-only。 */
export interface CreditBatch {
  id: number;
  kind: string;
  amount: number;
  remaining: number;
  /** 到期时间（ISO）；null = 不过期（运营赠送） */
  expires_at: string | null;
}

export interface CreditLedger {
  id: number;
  kind: string;
  action: string | null;
  delta: number;
  status: string;
  at: string;
  note: string;
}

export interface CreditSummary {
  balance: number;
  batches: CreditBatch[];
  ledger: CreditLedger[];
}

export const getCredits = () => api<CreditSummary>('/api/merchant/credits');
