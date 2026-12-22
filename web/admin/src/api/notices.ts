// 通知与活动（B）

export interface Notice {
  /** 封面图 URL（D-262，可空） */
  photos?: string[];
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
  signups?: { waitlisted: boolean; checked_in: boolean; name: string; phone: string; house: string; at: string }[];
}
