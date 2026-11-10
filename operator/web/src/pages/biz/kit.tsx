/**
 * 业务运营各模块共用的页面零件。
 * 这些模块目前用页面内的演示数据（还没接后端），操作只改本页状态，刷新即还原；
 * 页头统一挂「演示数据」标签，免得误以为已经落库。
 */
import { Search } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Card, Empty, PageHead, Pager, press, Seg, Stat, useToast } from '../../components/ui';

export type Tone = 'ok' | 'warn' | 'danger' | 'solid' | 'soft' | 'dim';

export function Tag({ tone, children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`tag${tone ? ` ${tone}` : ''}`}>{children}</span>;
}

/** 状态表：值 → [显示名, 颜色] */
export type StatusMap = Record<string, readonly [string, Tone]>;

export function Status({ map, value }: { map: StatusMap; value: string }) {
  const [label, tone] = map[value] ?? [value, 'dim'];
  return <Tag tone={tone}>{label}</Tag>;
}

export const DemoTag = () => (
  <span className="tag dim" title="页面内演示数据，操作刷新后还原">
    演示数据
  </span>
);

/** 业务页页头：标题 + 说明 + 演示数据标签（live = 已接后端，不挂）+ 操作按钮 */
export function BizHead({
  title,
  sub,
  actions,
  live,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  live?: boolean;
}) {
  return (
    <PageHead
      title={title}
      sub={sub}
      actions={
        <>
          {!live && <DemoTag />}
          {actions}
        </>
      }
    />
  );
}

export interface StatItem {
  label: string;
  value: ReactNode;
  unit?: string;
  foot?: ReactNode;
}

export function StatRow({ items }: { items: StatItem[] }) {
  return (
    <div className={`grid ${items.length === 3 ? 'g3' : 'g4'}`}>
      {items.map((s) => (
        <Stat key={s.label} label={s.label} value={s.value} unit={s.unit} foot={s.foot} />
      ))}
    </div>
  );
}

export interface Stage {
  value: string;
  label: string;
}

/**
 * 业务流程条：把一件事从头到尾要走的环节横着排出来。
 * 列表页上带每个环节的件数，点一下只看这个环节；详情里传 current 显示走到了哪一步。
 */
export function FlowStrip({
  stages,
  counts,
  active,
  onPick,
  current,
  failed,
}: {
  stages: Stage[];
  counts?: Record<string, number>;
  active?: string | null;
  onPick?: (v: string | null) => void;
  /** 详情模式：当前所在环节 */
  current?: string;
  /** 详情模式：在当前环节被驳回 / 失败 */
  failed?: boolean;
}) {
  const at = current ? stages.findIndex((s) => s.value === current) : -1;
  return (
    <ol className={`flow${onPick ? ' pick' : ''}`}>
      {stages.map((s, i) => {
        const state = current
          ? i < at
            ? 'done'
            : i === at
              ? failed
                ? 'bad'
                : 'now'
              : ''
          : active === s.value
            ? 'now'
            : '';
        const body = (
          <>
            <span className="flow-dot">{i + 1}</span>
            <span className="flow-label">{s.label}</span>
            {counts && <strong className="flow-count num">{counts[s.value] ?? 0}</strong>}
          </>
        );
        return (
          <li key={s.value} className={`flow-step ${state}`}>
            {onPick ? (
              <button
                type="button"
                aria-pressed={active === s.value}
                onClick={() => onPick(active === s.value ? null : s.value)}
              >
                {body}
              </button>
            ) : (
              <div>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export interface Col<T> {
  title: string;
  render: (r: T) => ReactNode;
  align?: 'r' | 'c';
  nowrap?: boolean;
}

/**
 * 标准列表页：页头 → 流程条（可按环节筛）→ 指标卡 → 表格（分类、搜索、分页）。
 * before / after 放在表格上方 / 下方的补充卡片。
 */
export function ListPage<T extends { id: string | number }>({
  title,
  sub,
  actions,
  stats,
  stages,
  stageOf,
  flowTitle = '业务流程',
  tabs,
  search,
  searchHint = '搜索',
  toolbar,
  columns,
  rows,
  onRow,
  before,
  after,
  empty = '没有符合条件的记录',
  size = 10,
  live,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  stats?: StatItem[];
  stages?: Stage[];
  stageOf?: (r: T) => string;
  flowTitle?: string;
  tabs?: { value: string; label: string; filter?: (r: T) => boolean }[];
  search?: (r: T) => string;
  searchHint?: string;
  toolbar?: ReactNode;
  columns: Col<T>[];
  rows: T[];
  onRow?: (r: T) => void;
  before?: ReactNode;
  after?: ReactNode;
  empty?: string;
  size?: number;
  /** 已接后端的页面：不挂「演示数据」标签 */
  live?: boolean;
}) {
  const [stage, setStage] = useState<string | null>(null);
  const [tab, setTab] = useState(tabs?.[0]?.value ?? '');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    if (stageOf) for (const r of rows) c[stageOf(r)] = (c[stageOf(r)] ?? 0) + 1;
    return c;
  }, [rows, stageOf]);
  const tabFilter = tabs?.find((t) => t.value === tab)?.filter;
  const list = rows.filter(
    (r) =>
      (!stage || stageOf?.(r) === stage) &&
      (!tabFilter || tabFilter(r)) &&
      (!q.trim() || (search?.(r) ?? '').toLowerCase().includes(q.trim().toLowerCase())),
  );
  const shown = list.slice((page - 1) * size, page * size);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  return (
    <div className="page">
      <BizHead title={title} sub={sub} actions={actions} live={live} />
      {stages && stageOf && (
        <Card
          title={flowTitle}
          hint="点环节只看这一步的记录"
          extra={
            stage && (
              <button className="link small" onClick={() => reset(() => setStage(null))}>
                看全部
              </button>
            )
          }
          className="flow-card"
        >
          <FlowStrip stages={stages} counts={counts} active={stage} onPick={(v) => reset(() => setStage(v))} />
        </Card>
      )}
      {stats && (
        <div className={stages ? 'mt' : ''}>
          <StatRow items={stats} />
        </div>
      )}
      {before && <div className="mt">{before}</div>}
      <Card flush className="mt">
        {(tabs || search || toolbar) && (
          <div className="toolbar">
            {tabs && (
              <Seg
                value={tab}
                onChange={(v) => reset(() => setTab(v))}
                items={tabs.map((t) => ({
                  value: t.value,
                  label: t.label,
                  count: (t.filter ? rows.filter(t.filter) : rows).length,
                }))}
              />
            )}
            <div className="grow" />
            {toolbar}
            {search && (
              <label className="search">
                <Search size={15} />
                <input
                  className="input sm"
                  placeholder={searchHint}
                  value={q}
                  onChange={(e) => reset(() => setQ(e.target.value))}
                />
              </label>
            )}
          </div>
        )}
        {shown.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.title} className={c.align ?? ''}>
                      {c.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={onRow ? 'clickable' : ''} {...(onRow ? press(() => onRow(r)) : {})}>
                    {columns.map((c) => (
                      <td key={c.title} className={`${c.align ?? ''}${c.nowrap ? ' nowrap' : ''}`}>
                        {c.render(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{empty}</Empty>
        )}
        {list.length > size && <Pager page={page} size={size} total={list.length} onPage={setPage} />}
      </Card>
      {after && <div className="mt">{after}</div>}
    </div>
  );
}

/** 本页演示数据：按 id 改一行并提示。返回 [行, 改行, 加行]。 */
export function useRows<T extends { id: string }>(init: T[] | (() => T[])) {
  const [rows, setRows] = useState<T[]>(init);
  const toast = useToast();
  const patch = (id: string, change: Partial<T>, msg?: string) => {
    setRows((l) => l.map((r) => (r.id === id ? { ...r, ...change } : r)));
    if (msg) toast(msg);
  };
  const add = (row: T, msg?: string) => {
    setRows((l) => [row, ...l]);
    if (msg) toast(msg);
  };
  return [rows, patch, add] as const;
}

/** 键值表：{ 名称: 值 }，按写的顺序排 */
export function KV({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl className="kv">
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface TimelineItem {
  title: ReactNode;
  meta?: ReactNode;
  note?: ReactNode;
  state?: 'done' | 'now' | 'bad' | 'todo';
}

/** 竖向处理记录 */
export function Timeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol className="tl">
      {items.map((it, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 处理记录按时间排，只增不改
        <li key={i} className={it.state ?? 'done'}>
          <div className="tl-title">{it.title}</div>
          {it.meta && <div className="tl-meta">{it.meta}</div>}
          {it.note && <div className="tl-note">{it.note}</div>}
        </li>
      ))}
    </ol>
  );
}

/** 进度条 + 百分比；超过 warn / danger 阈值变色 */
export function Meter({
  value,
  max = 1,
  warn,
  danger,
  text,
}: {
  value: number;
  max?: number;
  warn?: number;
  danger?: number;
  text?: ReactNode;
}) {
  const r = max ? value / max : 0;
  const tone = danger !== undefined && r >= danger ? 'danger' : warn !== undefined && r >= warn ? 'warn' : '';
  return (
    <div className="meter">
      <div className="bar-track">
        <div className={`bar-fill ${tone}`} style={{ width: `${Math.min(100, r * 100)}%` }} />
      </div>
      <span className="num">{text ?? `${(r * 100).toFixed(0)}%`}</span>
    </div>
  );
}

/** 详情抽屉里的小节 */
export function Section({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="biz-sec">
      <div className="biz-sec-head">
        <h4>{title}</h4>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** 金额：¥12,345；≥10 万显示「12.3 万」 */
export function yuan(v: number, short = false) {
  if (short && Math.abs(v) >= 100000) return `¥${(v / 10000).toFixed(1)} 万`;
  return `¥${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}

export const wan = (v: number) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)} 万` : v.toLocaleString('zh-CN'));
