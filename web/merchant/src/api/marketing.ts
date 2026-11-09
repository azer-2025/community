// 营销内容：/api/merchant/marketing（routers/marketing.py）
export type Channel = 'moments' | 'xhs' | 'douyin';

export interface Flag {
  word: string;
  start: number;
  end: number;
  category: string;
}

export interface MarketingMeta {
  channels: Record<Channel, string>;
  tones: string[];
  brief_max: number;
  drafts: number;
  stores: { id: number; name: string }[];
  products: { id: number; name: string; price_fen: number | null; store_id: number }[];
}

export interface Content {
  id: number;
  channel: Channel;
  channel_name: string;
  body: string;
  flagged: Flag[];
  /** 模型最后一行「提示：」，只在刚生成时有 */
  hint: string;
  status: string;
  status_name: string;
  created_at: string;
}
