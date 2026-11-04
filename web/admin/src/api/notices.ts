// 通知与活动（B）

export interface Notice {
  id: number;
  kind: 'notice' | 'activity';
  title: string;
  body: string;
  place: string;
  start_at: string | null;
  end_at: string | null;
  capacity: number;
  published: boolean;
  created_at: string;
  signup_count: number;
  signups?: { name: string; phone: string; house: string; at: string }[];
}
