// 生活助手 · 服务商（B2-49）：/api/life/providers
export type ProviderStatus = '待审核' | '合作中' | '暂停' | '终止';

export interface LifeMeta {
  catalog: Record<string, { item: string; pricing: string }[]>;
  pricing: Record<string, string>;
  status: Record<ProviderStatus, { listed: boolean; next: ProviderStatus[] }>;
  needs_worker: string[];
  short_name_max: number;
}

export interface ProviderBrief {
  id: number;
  code: string;
  name: string;
  short_name: string;
  categories: string[];
  service_phone: string;
  status: ProviderStatus;
  prices: number;
  workers: number;
  contract_to: string | null;
}

export interface WorkerRow {
  name: string;
  phone: string;
  cert: string;
  cert_expires: string;
  active: boolean;
}

export interface PriceRow {
  item: string;
  price_fen: number;
  tier: string;
  minimum: string;
  includes: string;
  excludes: string;
  duration_minutes: number;
  note: string;
}

export interface ProviderDetail extends ProviderBrief {
  credit_code: string;
  license_expires: string | null;
  owner_name: string;
  owner_phone: string;
  insurance: string;
  contract_from: string | null;
  settle_permille: number | null;
  worker_list: { name: string; phone: string; certs: { name: string; expires: string | null }[]; active: boolean }[];
  price_list: (PriceRow & { pricing: string; unit: string })[];
}
