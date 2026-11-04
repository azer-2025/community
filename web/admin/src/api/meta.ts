// 字典与业务规则：GET /api/meta（取自 backend/app/rules/）
import type { Role } from './auth';

export interface Meta {
  roles: Record<Role, string>;
  skills: string[];
  categories: string[];
  category_skill: Record<string, string>;
  urgency: Record<string, string>;
  urgency_limit_minutes: Record<string, number>;
  accept_timeout_minutes: number;
  ticket_status: Record<string, string>;
  ticket_transitions: Record<string, string[]>;
  alert_kind: Record<string, string>;
  alert_status: Record<string, string>;
  alert_outcomes: string[];
}
