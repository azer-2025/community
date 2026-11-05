// 后台账号：操作日志（后台账号与权限，B2-07、B2-08）

export interface OperationLog {
  id: number;
  at: string;
  staff_id: number;
  staff: string;
  action: string;
  action_name: string;
  target: string;
  detail: string;
  ip: string;
}

export interface OperationLogPage {
  total: number;
  /** 动作代码 → 名字，做筛选下拉 */
  actions: Record<string, string>;
  items: OperationLog[];
}
