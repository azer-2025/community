// 网格助手：走访记录（B2-63）

export interface GridVisit {
  id: number;
  staff: string;
  house: string;
  resident: string;
  visited_at: string;
  topic: string;
  notes: string;
  needs: string;
  follow_up: string;
  /** 跟进到期日 YYYY-MM-DD，没有待办为 null */
  follow_up_on: string | null;
  done_at: string | null;
  overdue: boolean;
}

export interface GridVisitPage {
  total: number;
  /** 还没跟进完的待办数 */
  todo: number;
  items: GridVisit[];
}
