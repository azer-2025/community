import { Camera, ChartPie, ChevronLeft, ChevronRight, PencilLine, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Empty,
  ErrorState,
  IosSheet,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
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
  netAmount,
  shiftMonth,
  today,
  yuan,
} from '../api';
import { EntryRow } from '../parts';

const ADVICE_MIN = 3;

/** 生活记账首页：月份切换、本月收支、节省建议、流水；底部拍小票、记一笔。 */
export default function Home() {
  const [sheet, setSheet] = useState<'analysis' | 'tips' | 'entries'>();
  const [params, setParams] = useSearchParams();
  const thisMonth = today().slice(0, 7);
  const month = params.get('m') || thisMonth;
  const go = (step: number) => setParams({ m: shiftMonth(month, step) }, { replace: true });
  const navigate = useNavigate();
  const [sum, reloadSum, sumErr] = useLoad(() => getMonth(month), [month]);
  const [list, reloadList, listErr] = useLoad(() => getEntries(month), [month]);

  return (
    <div className="r-page lg-page lg-overview">
      <NavBar title="生活记账" />
      <div className="r-scroll lg-scroll">
        <div className="lg-month">
          <b>{monthText(month)}</b>
          <button type="button" aria-label="上个月" onClick={() => go(-1)}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" aria-label="下个月" disabled={month >= thisMonth} onClick={() => go(1)}>
            <ChevronRight size={20} />
          </button>
        </div>
        {sumErr ? (
          <ErrorState message={sumErr} onRetry={reloadSum} />
        ) : !sum ? (
          <MonthSkeleton />
        ) : (
          <>
            <Summary s={sum} />
            <div className="lg-shortcuts">
              <button type="button" onClick={() => setSheet('analysis')} aria-haspopup="dialog">
                <ChartPie size={19} />
                支出分析
                <ChevronRight size={15} />
              </button>
              <button type="button" onClick={() => setSheet('tips')} aria-haspopup="dialog">
                <Sparkles size={19} />
                省钱建议
                <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
        {listErr ? (
          <ErrorState message={listErr} onRetry={reloadList} />
        ) : list ? (
          list.length === 0 ? (
            <Entries list={list} />
          ) : (
            <section className="lg-recent">
              <div className="lg-recent-title">
                <h2>最近账目</h2>
                <button type="button" aria-haspopup="dialog" onClick={() => setSheet('entries')}>
                  全部 {list.length} 笔<ChevronRight size={15} />
                </button>
              </div>
              <div className="lg-list">
                {list.slice(0, 3).map((e) => (
                  <EntryRow key={e.id} e={e} showDate />
                ))}
              </div>
            </section>
          )
        ) : (
          <EntriesSkeleton />
        )}
      </div>
      {sheet && (
        <IosSheet
          className="lg-panel"
          subtitle={monthText(month)}
          onClose={() => setSheet(undefined)}
          title={{ analysis: '支出分析', tips: '省钱建议', entries: '全部账目' }[sheet]}
        >
          {sheet === 'entries' && list && <Entries list={list} />}
          {sheet === 'analysis' && sum && (
            <>
              <div className="lg-compare">
                <span>
                  本月支出 <b>¥{yuan(sum.expense_fen)}</b>
                </span>
                <span>
                  上月支出 <b>¥{yuan(sum.last_expense_fen)}</b>
                </span>
              </div>
              <p className="lg-muted">本月共 {sum.expense_count} 笔支出</p>
            </>
          )}
          {sheet === 'tips' && sum && <AdviceCard s={sum} />}
        </IosSheet>
      )}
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

function MonthSkeleton() {
  return (
    <Skeleton>
      <div className="lg-sum">
        <Sk w="100%" h={135} r={16} />
      </div>
      <div className="lg-shortcuts">
        <Sk w="100%" h={48} r={15} />
      </div>
    </Skeleton>
  );
}

function EntriesSkeleton() {
  return (
    <Skeleton>
      <div className="lg-list">
        {[1, 2, 3].map((id) => (
          <div key={id} className="lg-row">
            <Sk w={40} h={40} r={12} />
            <Sk w="72%" h={16} r={5} />
            <Sk w={58} h={16} r={5} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function Summary({ s }: { s: Month }) {
  const pct = s.change_percent;
  return (
    <section className="lg-sum" aria-label="月度收支">
      <div className="lg-total-head">
        <small>本月支出</small>
        {pct !== null && (
          <span className={pct > 0 ? 'is-higher' : ''}>
            较上月{pct > 0 ? '多花' : pct < 0 ? '少花' : '持平'}
            {pct !== 0 && ` ${Math.abs(pct)}%`}
          </span>
        )}
      </div>
      <div className="big">
        <i>¥</i>
        {yuan(s.expense_fen)}
      </div>
      <div className="lg-sum-row">
        <div>
          <small>收入</small>
          <b>¥{yuan(s.income_fen)}</b>
        </div>
        <div>
          <small>结余</small>
          <b>¥{yuan(s.balance_fen)}</b>
        </div>
      </div>
    </section>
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
      ) : !data ? (
        <p className="lg-muted">正在读取建议…</p>
      ) : advice ? (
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
        手动记一笔，或拍小票识别。社区里的线上消费成功后会自动记账。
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
        const out = rows.filter((e) => e.kind === 'expense').reduce((n, e) => n + netAmount(e), 0);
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
