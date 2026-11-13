import { Camera, ChevronLeft, ChevronRight, FileUp, PencilLine, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Empty, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
import {
  type Advice,
  BASE,
  dayText,
  type Entry,
  getAdvice,
  getEntries,
  getMonth,
  type Month,
  makeAdvice,
  monthText,
  shiftMonth,
  today,
  yuan,
} from '../api';
import { EntryRow, hueOf } from '../parts';

const ADVICE_MIN = 3;

/** 家庭账本首页：月份切换、本月收支、分类占比、节省建议、流水；底部拍小票、记一笔。 */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const thisMonth = today().slice(0, 7);
  const month = params.get('m') || thisMonth;
  const go = (step: number) => setParams({ m: shiftMonth(month, step) }, { replace: true });
  const navigate = useNavigate();
  const [sum, reloadSum, sumErr] = useLoad(() => getMonth(month), [month]);
  const [list, reloadList, listErr] = useLoad(() => getEntries(month), [month]);

  return (
    <div className="r-page lg-page">
      <NavBar
        title="家庭账本"
        right={
          <Link to={`${BASE}/import`} className="lg-icon" aria-label="导入账单">
            <FileUp size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll lg-scroll">
        <div className="lg-month">
          <button type="button" aria-label="上个月" onClick={() => go(-1)}>
            <ChevronLeft size={20} />
          </button>
          <b>{monthText(month)}</b>
          <button type="button" aria-label="下个月" disabled={month >= thisMonth} onClick={() => go(1)}>
            <ChevronRight size={20} />
          </button>
        </div>
        {sumErr ? (
          <ErrorState message={sumErr} onRetry={reloadSum} />
        ) : !sum ? (
          <Loading />
        ) : (
          <>
            <Summary s={sum} />
            <Categories s={sum} />
            <AdviceCard key={month} s={sum} />
          </>
        )}
        {listErr ? <ErrorState message={listErr} onRetry={reloadList} /> : list && <Entries list={list} />}
      </div>
      <div className="lg-actions">
        <Button kind="ghost" onClick={() => navigate(`${BASE}/scan`)}>
          <Camera size={20} />
          拍小票
        </Button>
        <Button onClick={() => navigate(`${BASE}/add`)}>
          <PencilLine size={20} />
          记一笔
        </Button>
      </div>
    </div>
  );
}

function Summary({ s }: { s: Month }) {
  const pct = s.change_percent;
  return (
    <div className="r-card lg-sum">
      <small>{monthText(s.month)}支出（元）</small>
      <div className="big">
        <i>¥</i>
        {yuan(s.expense_fen)}
      </div>
      <div className="lg-sum-row">
        <div>
          <small>收入</small>
          <b>{yuan(s.income_fen)}</b>
        </div>
        <div>
          <small>结余</small>
          <b>{yuan(s.balance_fen)}</b>
        </div>
      </div>
      <div className="lg-change">
        {pct === null ? (
          <span>上个月没有记账，先记着，下个月就能比了</span>
        ) : (
          <>
            <span>比{monthText(s.last_month).slice(5)}</span>
            <Pill tone={pct > 0 ? 'orange' : 'green'}>
              {pct > 0 ? '多花' : pct < 0 ? '少花' : '持平'} {pct !== 0 && `${Math.abs(pct)}%`}
            </Pill>
            <span>上月支出 {yuan(s.last_expense_fen)} 元</span>
          </>
        )}
      </div>
    </div>
  );
}

function Categories({ s }: { s: Month }) {
  if (!s.categories.length) return null;
  return (
    <div className="r-card">
      <div className="lg-card-title">支出分类</div>
      <div className="lg-bar" aria-hidden>
        {s.categories.map((c) => (
          <span key={c.category} style={{ width: `${c.percent}%`, background: hueOf(c.category) }} />
        ))}
      </div>
      <div className="lg-cats">
        {s.categories.map((c) => {
          const diff = c.fen - c.last_fen;
          return (
            <div key={c.category} className="lg-cat">
              <i style={{ background: hueOf(c.category) }} />
              <span>
                {c.name}
                <em>{c.percent}%</em>
              </span>
              <b>
                {yuan(c.fen)}
                {s.change_percent !== null && diff !== 0 && (
                  <small>
                    比上月{diff > 0 ? '多' : '少'} {yuan(Math.abs(diff))}
                  </small>
                )}
              </b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AdviceCard({ s }: { s: Month }) {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => getAdvice(s.month), [s.month]);
  const [fresh, setFresh] = useState<Advice>();
  const [busy, setBusy] = useState(false);
  const advice = fresh ?? data?.advice ?? null;
  const enough = s.expense_count >= ADVICE_MIN;
  const run = () => {
    setBusy(true);
    makeAdvice(s.month)
      .then((r) => setFresh(r.advice))
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="r-card">
      <div className="lg-card-title">
        <span>怎么省一点</span>
        {advice && <Pill tone="blue">{advice.label}</Pill>}
      </div>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? null : advice ? (
        <>
          <ol className="lg-tips">
            {advice.tips.map((t, i) => (
              <li key={t.title}>
                <span>{i + 1}</span>
                <div>
                  <b>{t.title}</b>
                  <p>{t.detail}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="lg-foot">
            <span>按生成时的 {advice.entries} 笔支出给的建议</span>
            <button type="button" className="lg-link" onClick={run} disabled={busy}>
              {busy ? '正在重新生成…' : '重新生成'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="lg-muted">
            {enough
              ? 'AI 看看这个月的账，给 3 条实在的省钱建议。'
              : `这个月至少记 ${ADVICE_MIN} 笔支出，AI 才能给建议。`}
          </p>
          <Button kind="ghost" block disabled={!enough} loading={busy} onClick={run}>
            <Sparkles size={18} />
            {busy ? '正在看账…' : '给我省钱建议'}
          </Button>
        </>
      )}
    </div>
  );
}

function Entries({ list }: { list: Entry[] }) {
  if (!list.length)
    return (
      <Empty>
        这个月还没有记账
        <br />
        拍一张小票，或者导入微信、支付宝账单试试
      </Empty>
    );
  const days: [string, Entry[]][] = [];
  for (const e of list) {
    const last = days[days.length - 1];
    if (last && last[0] === e.spent_on) last[1].push(e);
    else days.push([e.spent_on, [e]]);
  }
  return (
    <>
      {days.map(([day, rows]) => {
        const out = rows.filter((e) => e.kind === 'expense').reduce((n, e) => n + e.amount_fen, 0);
        return (
          <section key={day}>
            <div className="lg-day">
              <span>{dayText(day)}</span>
              {out > 0 && <span>支出 {yuan(out)}</span>}
            </div>
            <div className="lg-list">
              {rows.map((e) => (
                <EntryRow key={e.id} e={e} />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
