import { Check, ChevronRight, HelpCircle, X } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Pill } from '../../components';
import { BASE, type Brief, type MatchRow, moneyText, RESULT_TONE } from './api';

/** 进场一条条往上浮：style={rise(i)} */
export const rise = (i: number) => ({ '--i': Math.min(i, 12) }) as CSSProperties;

/** 匹配结果的说法：「符合」在居民端说成「条件对上了」，避免让人以为一定能批 */
export const RESULT_WORD: Record<string, string> = {
  符合: '条件对上了',
  可能符合: '可能符合',
  缺信息: '缺信息',
  不符合: '不符合',
  请自己确认: '自己对照',
};

/** 一条政策的 Apple Wallet 福利凭证卡：左金额 / 右详情与匹配理由 */
export function PolicyCard({ p, i }: { p: Brief; i: number }) {
  const r = p.match.result;
  const mt = moneyText(p);
  const stubCls = r === '符合' ? 'is-fit' : r === '可能符合' ? 'is-maybe' : '';
  return (
    <Link to={`${BASE}/p/${p.code}`} className="po-voucher po-in" style={rise(i)}>
      <span className={`po-stub ${stubCls}`}>
        <b className="po-stub-val">{mt || '补贴'}</b>
        <span className="po-stub-sub">{p.topic || '惠民政策'}</span>
      </span>
      <span className="po-vbody">
        <span className="po-vtop">
          <b>{p.name}</b>
          <Pill tone={RESULT_TONE[r]}>{RESULT_WORD[r]}</Pill>
        </span>
        <span className={`po-vwhy ${r === '符合' ? 'ok' : ''}`}>{r === '请自己确认' ? p.summary : p.match.reason}</span>
        <span className="po-vfoot">
          <span>{p.region}</span>
          <ChevronRight size={15} aria-hidden="true" />
        </span>
      </span>
    </Link>
  );
}

/** 条件逐条：✓ 满足、? 缺信息、✗ 不满足；同组号的几行是「满足一项就行」 */
export function Conditions({ rows }: { rows: MatchRow[] }) {
  const groups: { key: string; rows: MatchRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (r.group_no && last && last.key === r.group_no) last.rows.push(r);
    else groups.push({ key: r.group_no || `#${groups.length}`, rows: [r] });
  }
  return (
    <div className="po-conds">
      {groups.map((g) => (
        <div key={g.key} className={g.rows.length > 1 ? 'po-or' : ''}>
          {g.rows.length > 1 && <small className="po-or-h">下面满足一项就行</small>}
          {g.rows.map((r) => (
            <div key={`${r.field}${r.text}`} className="po-cond">
              <Mark result={r.result} />
              <div>
                <b>{r.text}</b>
                <small>{r.mine}</small>
                {r.note && <small className="po-note">原文：{r.note}</small>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Mark({ result }: { result: MatchRow['result'] }) {
  if (result === '满足')
    return (
      <i className="po-mk ok" role="img" aria-label="满足">
        <Check size={14} strokeWidth={3} />
      </i>
    );
  if (result === '不满足')
    return (
      <i className="po-mk no" role="img" aria-label="不满足">
        <X size={14} strokeWidth={3} />
      </i>
    );
  return (
    <i className="po-mk q" role="img" aria-label="缺信息">
      <HelpCircle size={15} strokeWidth={2.4} />
    </i>
  );
}

export function Block({
  title,
  extra,
  children,
  i = 0,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
  i?: number;
}) {
  return (
    <section className="po-blk po-in" style={rise(i)}>
      <h3>
        {title}
        {extra}
      </h3>
      {children}
    </section>
  );
}
