/**
 * 接了后端的两条线（派单履约、分润与结算）共用的类型和小零件。
 * 状态名、时限、扣罚规则都从后端 /options 拿，页面不写死。
 */
import { useState } from 'react';
import { api } from '../../api/client';
import { Confirm, Field, Modal, useAction } from '../../components/ui';
import type { Stage, StatusMap, TimelineItem, Tone } from './kit';

export interface Ev {
  at: string;
  actor: string;
  action: string;
  note: string;
}

export interface ServiceOptions {
  services: Record<string, { category: string; price: number; minutes: number }>;
  order_status: Record<string, string>;
  order_stages: string[];
  modes: Record<string, string>;
  step_limit: Record<string, number>;
  auto_on_timeout: Record<string, string>;
  grade_weight: Record<string, number>;
  liability: Record<string, string>;
  complaint_status: Record<string, string>;
  complaint_sources: Record<string, string>;
  sla_metrics: { key: string; name: string; unit: string; target: number; weight: number; better: 'low' | 'high' }[];
  sla_grades: [number, string][];
  sla_penalty: Record<string, number>;
  sla_status: Record<string, string>;
  sla_min_orders: number;
  communities: { id: number; name: string }[];
  period: string;
}

export interface FinanceOptions {
  bill_kinds: Record<string, string>;
  bill_status: Record<string, string>;
  bill_stages: string[];
  line_kinds: Record<string, string>;
  settle_status: Record<string, string>;
  settle_stages: string[];
  settle_dirs: Record<string, string>;
  property_rate: number;
  approver_roles: string[];
  current: string;
  last: string;
}

/** 入驻 / 资质 / 接入（/api/onboard/options） */
export interface OnboardOptions {
  stages: Record<string, string>;
  categories: string[];
  required: Record<string, { company: string[]; staff: string[] }>;
  services: Record<string, string[]>;
  cert_result: Record<string, string>;
  access_modes: Record<string, string>;
  access_cases: Record<string, number>;
  access_status: Record<string, string>;
  remind_days: number[];
  staff_capacity: number;
  share_rate_default: number;
  share_rate_range: [number, number];
  capacity_range: [number, number];
  trial: { weight: number; days: number; min_orders: number; pass_score: number };
  communities: { id: number; name: string }[];
  period: string;
  next_period: string;
  today: string;
}

export interface ProviderRow {
  id: number;
  code: string;
  name: string;
  short: string;
  category: string;
  communities: number[];
  community_names: string[];
  legal: string;
  phone: string;
  credit_code: string;
  staff: number;
  channel: string;
  stage: string;
  rejected: boolean;
  opinion: string;
  handler: string;
  submitted_at: string;
  access_mode: string;
  access_status: string;
  cases_passed: number;
  cases_total: number;
  trial_community_id: number | null;
  trial_community: string | null;
  trial_started_at: string | null;
  live_at: string | null;
  paused: boolean;
  pause_reason: string;
  signed: boolean;
  rate: number | null;
  rate_next: number | null;
  next_period: string;
  grade: string;
  weight: number;
  capacity: number;
  capacity_now: number;
  load: number;
  onboarded: boolean;
  block: string;
  gaps: string[];
  missing: string[];
  off_duty: string[];
  certs: { total: number; bad: number; pending: number; soon: number };
}

export interface CredRow {
  id: number;
  provider_id: number;
  provider: string;
  provider_name: string;
  provider_stage: string;
  onboarded: boolean;
  kind: string;
  holder: string;
  no: string;
  method: string;
  result: string;
  /** ok 有效 / expired 已过期 / fail 不通过 / manual 待人工复核 / wait 待核验 */
  state: string;
  note: string;
  expire_on: string | null;
  days_left: number | null;
  uploaded_at: string;
  /** 对接单的影响：停岗 / 服务商停派 / 空 */
  effect: string;
}

export interface ProviderDetail extends ProviderRow {
  required: { company: string[]; staff: string[] };
  credentials: CredRow[];
  rates: { rate: number; from_period: string; actor: string; note: string }[];
  trial: {
    days: number;
    orders: number;
    closed: number;
    score: number;
    checks: { name: string; value: string; ok: boolean }[];
  } | null;
  services: string[];
  events: Ev[];
}

/** 证照状态（按今天现算的） */
export const CERT_STATE: StatusMap = {
  ok: ['有效', 'ok'],
  expired: ['已过期', 'danger'],
  fail: ['核验不通过', 'danger'],
  manual: ['待人工复核', 'warn'],
  wait: ['待核验', 'soft'],
};

export const pct = (r: number | null) => (r == null ? '—' : `${Math.round(r * 1000) / 10}%`);

export const stagesOf = (names: Record<string, string>, keys: string[]): Stage[] =>
  keys.map((k) => ({ value: k, label: names[k] }));

/** 状态名 + 颜色 → StatusMap */
export function statusMap(names: Record<string, string>, tones: Record<string, Tone>): StatusMap {
  return Object.fromEntries(Object.entries(names).map(([k, v]) => [k, [v, tones[k] ?? 'soft'] as const]));
}

/** 处理记录 → 时间线（最后一条是当前） */
export function timeline(evs: Ev[], fmt: (iso: string) => string): TimelineItem[] {
  return evs.map((e, i) => ({
    title: e.action,
    meta: `${fmt(e.at)} · ${e.actor}`,
    note: e.note || undefined,
    state: i === evs.length - 1 ? 'now' : 'done',
  }));
}

/** 时限：剩多少 / 超时多少 */
export function left(deadline: string | null, now = Date.now()): { text: string; over: boolean } | null {
  if (!deadline) return null;
  const m = Math.round((new Date(deadline).getTime() - now) / 60000);
  const a = Math.abs(m);
  const t =
    a >= 1440
      ? `${Math.floor(a / 1440)} 天 ${Math.floor((a % 1440) / 60)} 小时`
      : a >= 60
        ? `${Math.floor(a / 60)} 小时 ${a % 60} 分`
        : `${a} 分钟`;
  return { text: m < 0 ? `超时 ${t}` : `剩 ${t}`, over: m < 0 };
}

/** 发一个动作；成功后刷新。返回给 Confirm 用的 Promise（失败返回 undefined，弹窗不关）。 */
export function useAct(after: () => void) {
  const { run, busy } = useAction();
  const act = <T = unknown>(path: string, json: object = {}, ok = '已处理') =>
    run(() => api<T>(path, { method: 'POST', json }), ok).then((r) => {
      if (r !== undefined) after();
      return r;
    });
  return { act, busy };
}

/** 要填原因的动作：用 Confirm 弹窗收原因 */
export function ReasonButton({
  label,
  title,
  text,
  need = '原因',
  danger,
  primary,
  onOk,
}: {
  label: string;
  title: string;
  text: string;
  need?: string;
  danger?: boolean;
  primary?: boolean;
  onOk: (reason: string) => Promise<unknown> | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`btn${primary ? ' primary' : ''}`} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <Confirm
          title={title}
          text={text}
          need={need}
          danger={danger}
          okText={label}
          onOk={onOk}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** 填一个或几个字段的小弹窗 */
export function FormButton({
  label,
  title,
  primary,
  fields,
  onOk,
  hint,
}: {
  label: string;
  title: string;
  primary?: boolean;
  fields: {
    key: string;
    label: string;
    type?: 'text' | 'number' | 'select' | 'textarea' | 'date';
    options?: [string, string][];
    init?: string;
  }[];
  onOk: (v: Record<string, string>) => Promise<unknown> | undefined;
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, string>>({});
  const start = () => {
    setV(Object.fromEntries(fields.map((f) => [f.key, f.init ?? f.options?.[0]?.[0] ?? ''])));
    setOpen(true);
  };
  return (
    <>
      <button className={`btn${primary ? ' primary' : ''}`} onClick={start}>
        {label}
      </button>
      {open && (
        <Modal
          title={title}
          width={480}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  if ((await onOk(v)) !== undefined) close();
                }}
              >
                确定
              </button>
            </>
          )}
        >
          <div className="form-grid">
            {fields.map((f) => (
              <Field key={f.key} label={f.label} full>
                {f.type === 'select' ? (
                  <select
                    className="select"
                    value={v[f.key] ?? ''}
                    onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                  >
                    {f.options?.map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'textarea' ? (
                  <textarea
                    className="textarea"
                    rows={3}
                    value={v[f.key] ?? ''}
                    onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                  />
                ) : (
                  <input
                    className="input"
                    type={f.type ?? 'text'}
                    value={v[f.key] ?? ''}
                    onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                  />
                )}
              </Field>
            ))}
          </div>
          {hint && <p className="muted small mt">{hint}</p>}
        </Modal>
      )}
    </>
  );
}
