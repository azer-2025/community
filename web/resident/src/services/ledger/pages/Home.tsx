import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  List,
  PencilLine,
  ReceiptText,
  Sparkles,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Empty, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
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
import { mergeMonthCategories, useCustomCategories } from '../custom-categories';
import { MonthWheelPicker } from '../MonthWheelPicker';
import { EntryRow, hueOf, iconOf } from '../parts';
import {
  AvatarCircle,
  AvatarStackCard,
  type BarSegment,
  GlassMoreMenu,
  LedgerHeader,
  LedgerSheet,
  ProportionBarCard,
  SlidingSeg,
} from '../SplitUi';
import {
  computeEqualFen,
  createDefaultSplit,
  formatFenFixed,
  loadActiveMemberIds,
  type SplitRecord,
  saveActiveMemberIds,
  splitColorAt,
  upsertSplit,
  useSplitPeople,
  useSplitRecords,
} from '../split-store';
import { SplitBillEditor } from './SplitBill';

const ADVICE_MIN = 3;
type HomeTab = 'entries' | 'categories' | 'split';

const HOME_TABS: { value: HomeTab; label: string }[] = [
  { value: 'entries', label: '明细' },
  { value: 'categories', label: '分类' },
  { value: 'split', label: '分账' },
];

/**
 * 生活记账首页（1:1 复刻截图 3 & 4 + 视频微交互）：
 * 纯白画布 + 柔和 #F6F6F6 圆角卡片 + 家庭成员叠放头像「+」毛玻璃浮层 + 月度总支出卡（橙色「记一笔」）
 * + 三段滑动胶囊（明细 / 分类 / 分账）+ 彩色圆角比例条 + 右上角「...」毛玻璃菜单。
 */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const thisMonth = today().slice(0, 7);
  const month = params.get('m') || thisMonth;
  const tab = (params.get('t') as HomeTab) || 'entries';
  const navigate = useNavigate();

  const [sum, reloadSum, sumErr] = useLoad(() => getMonth(month), [month]);
  const [list, reloadList, listErr] = useLoad(() => getEntries(month), [month]);

  useEffect(() => {
    const refresh = () => {
      reloadSum();
      reloadList();
    };
    window.addEventListener('hys-ledger-entries-changed', refresh);
    return () => window.removeEventListener('hys-ledger-entries-changed', refresh);
  }, [reloadList, reloadSum]);
  const [sheet, setSheet] = useState<'tips' | 'entries' | 'month'>();

  const { people, addCustom } = useSplitPeople();
  useCustomCategories();
  const [activeMembers, setActiveMembers] = useState<string[]>(() => loadActiveMemberIds());
  const savedSplits = useSplitRecords();
  const [quickSplit, setQuickSplit] = useState<SplitRecord>(() => {
    const first = savedSplits[0];
    if (first) return first;
    return createDefaultSplit({ id: 'quick-home', memberIds: loadActiveMemberIds() });
  });

  const goMonth = (step: number) => {
    const next = new URLSearchParams(params);
    next.set('m', shiftMonth(month, step));
    setParams(next, { replace: true });
  };

  const selectMonth = (targetMonth: string) => {
    const next = new URLSearchParams(params);
    next.set('m', targetMonth);
    setParams(next, { replace: true });
    setSheet(undefined);
  };

  const setTab = (nextTab: HomeTab) => {
    const next = new URLSearchParams(params);
    if (nextTab === 'entries') next.delete('t');
    else next.set('t', nextTab);
    setParams(next, { replace: true });
  };

  const toggleHomeMember = (id: string) => {
    const exists = activeMembers.includes(id);
    const nextIds = exists ? activeMembers.filter((x) => x !== id) : [...activeMembers, id];
    if (nextIds.length === 0) return;
    setActiveMembers(nextIds);
    saveActiveMemberIds(nextIds);
    // 同步到分账草稿，让首页切换人数时分账页立即联动
    setQuickSplit((cur) => {
      const nextEqual = computeEqualFen(cur.totalFen, nextIds);
      const nextShares = { ...cur.shares };
      for (const mid of nextIds) if (!nextShares[mid]) nextShares[mid] = 1;
      const updated: SplitRecord = {
        ...cur,
        memberIds: nextIds,
        amountsFen: cur.mode === 'equal' ? nextEqual : cur.amountsFen,
        shares: nextShares,
      };
      upsertSplit(updated);
      return updated;
    });
  };

  const mergedCategories = sum ? mergeMonthCategories(sum, list) : [];

  const categorySegments: BarSegment[] = useMemo(() => {
    if (!mergedCategories.length) return [];
    const sorted = [...mergedCategories].sort((a, b) => b.fen - a.fen);
    const top = sorted.slice(0, 4);
    const restFen = sorted.slice(4).reduce((s, c) => s + c.fen, 0);
    const segs: BarSegment[] = top.map((c, idx) => ({
      key: c.category,
      label: c.name,
      value: c.fen,
      color: splitColorAt(idx),
    }));
    if (restFen > 0) {
      segs.push({ key: '_rest', label: '其他', value: restFen, color: '#D4D4D8' });
    }
    return segs;
  }, [mergedCategories]);

  const menuItems = [
    {
      key: 'scan',
      label: '拍小票识别记账',
      icon: <Camera size={16} />,
      onClick: () => navigate(`${BASE}/scan`),
    },
    {
      key: 'split',
      label: '新建 AA 分账',
      icon: <Users size={16} />,
      onClick: () => navigate(`${BASE}/split`),
    },
    {
      key: 'tips',
      label: 'AI 省钱建议',
      icon: <Sparkles size={16} />,
      dividerBefore: true,
      onClick: () => setSheet('tips'),
    },
    ...(list && list.length > 0
      ? [
          {
            key: 'all',
            label: `查看全部 ${list.length} 笔账目`,
            icon: <List size={16} />,
            onClick: () => setSheet('entries'),
          },
        ]
      : []),
  ];

  const handleQuickSplitChange = (next: SplitRecord) => {
    setQuickSplit(next);
    setActiveMembers(next.memberIds);
    saveActiveMemberIds(next.memberIds);
    upsertSplit(next);
  };

  return (
    <div className="r-page sb-page">
      <LedgerHeader title="生活记账" right={<GlassMoreMenu items={menuItems} />} />

      <div className="r-scroll sb-scroll">
        {/* 卡片 1：家庭共享成员叠放头像 + 毛玻璃添加浮层 */}
        <AvatarStackCard
          label="家庭共享"
          people={people}
          selectedIds={activeMembers}
          lockedIds={['me']}
          onToggle={toggleHomeMember}
          onAddCustom={addCustom}
        />

        {/* 卡片 2：月度总支出卡片（对齐参考图 Dinner at Grofers 总计卡） */}
        {sumErr ? (
          <div className="sb-card">
            <ErrorState message={sumErr} onRetry={reloadSum} />
          </div>
        ) : !sum ? (
          <Skeleton>
            <div className="sb-card sb-total-card">
              <Sk w={120} h={20} r={6} />
              <Sk w={190} h={14} r={5} style={{ marginTop: 8 }} />
              <Sk w={160} h={36} r={10} style={{ marginTop: 22, marginLeft: 'auto' }} />
            </div>
          </Skeleton>
        ) : (
          <section className="sb-card sb-total-card" aria-label="月度收支概览">
            <div className="sb-total-top">
              <div className="sb-total-info">
                <div className="sb-month-row">
                  <button
                    type="button"
                    className="sb-month-trigger"
                    aria-label={`选择月份，当前 ${monthText(month)}`}
                    onClick={() => setSheet('month')}
                  >
                    <h2>{monthText(month)}</h2>
                    <ChevronDown size={15} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                  <button type="button" className="sb-month-btn" aria-label="上个月" onClick={() => goMonth(-1)}>
                    <ChevronLeft size={16} strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    className="sb-month-btn"
                    aria-label="下个月"
                    disabled={month >= thisMonth}
                    onClick={() => goMonth(1)}
                  >
                    <ChevronRight size={16} strokeWidth={2.2} />
                  </button>
                </div>
                <small>
                  收入 ¥{yuan(sum.income_fen)} · 结余 ¥{yuan(sum.balance_fen)}
                </small>
              </div>
              <button type="button" className="sb-edit-link" onClick={() => navigate(`${BASE}/add`)}>
                记一笔
              </button>
            </div>
            <div className="sb-total-bottom">
              <span className="sb-muted">本月支出</span>
              <div className="sb-total-num">
                <i>¥</i>
                <b>{formatFenFixed(sum.expense_fen)}</b>
              </div>
            </div>
          </section>
        )}

        {/* 三段滑动胶囊：明细 | 分类 | 分账 */}
        <SlidingSeg options={HOME_TABS} value={tab} onChange={setTab} ariaLabel="记账视图切换" />

        {/* 视图 A：明细 */}
        {tab === 'entries' && (
          <>
            {sum && categorySegments.length > 0 && (
              <ProportionBarCard
                leftLabel={
                  sum.change_percent === null
                    ? '支出分布'
                    : `较上月${sum.change_percent >= 0 ? '多花' : '少花'} ${Math.abs(sum.change_percent)}%`
                }
                rightValue={`共 ${sum.count} 笔`}
                rightTone={sum.change_percent && sum.change_percent > 10 ? 'accent' : 'default'}
                segments={categorySegments}
                total={sum.expense_fen}
              />
            )}

            {listErr ? (
              <ErrorState message={listErr} onRetry={reloadList} />
            ) : !list ? (
              <EntriesSkeleton />
            ) : list.length === 0 ? (
              <div className="sb-empty-wrap">
                <Empty>
                  这个月还没有记账
                  <br />
                  点击右上角「记一笔」或底部拍小票开始
                </Empty>
              </div>
            ) : (
              <section className="sb-people-list" aria-label="本月账目">
                {list.slice(0, 8).map((e) => (
                  <EntryRow key={e.id} e={e} showDate />
                ))}
                {list.length > 8 && (
                  <button type="button" className="sb-more-pill" onClick={() => setSheet('entries')}>
                    查看全部 {list.length} 笔账目
                  </button>
                )}
              </section>
            )}
          </>
        )}

        {/* 视图 B：分类 */}
        {tab === 'categories' && (
          <>
            {sum && mergedCategories.length > 0 ? (
              <>
                <ProportionBarCard
                  leftLabel="本月分类支出"
                  rightValue={`¥${formatFenFixed(sum.expense_fen)}`}
                  segments={categorySegments}
                  total={sum.expense_fen}
                />
                <section className="sb-people-list" aria-label="分类明细">
                  {mergedCategories.map((c, idx) => {
                    const diff = c.fen - c.last_fen;
                    const diffText =
                      sum.change_percent !== null && diff !== 0
                        ? ` · 较上月${diff > 0 ? '多' : '少'} ¥${yuan(Math.abs(diff))}`
                        : '';
                    return (
                      <div key={c.category} className="sb-person-row">
                        <AvatarCircle name={c.name} emoji={iconOf(c.category)} toneIdx={idx} size={42} />
                        <div className="sb-person-meta">
                          <b>{c.name}</b>
                          <small>
                            占支出 {c.percent}%{diffText}
                          </small>
                        </div>
                        <span className="sb-amt-pill">
                          <i>¥</i>
                          {formatFenFixed(c.fen)}
                        </span>
                      </div>
                    );
                  })}
                </section>
              </>
            ) : (
              <div className="sb-empty-wrap">
                <Empty>这个月还没有支出分类数据</Empty>
              </div>
            )}
            <button type="button" className="sb-more-pill" onClick={() => setSheet('tips')}>
              <Sparkles size={15} aria-hidden="true" />
              查看 AI 省钱建议
            </button>
          </>
        )}

        {/* 视图 C：分账（1:1 复刻截图 3/4 与视频交互） */}
        {tab === 'split' && (
          <div className="sb-inline-split">
            <SplitBillEditor
              record={quickSplit}
              people={people}
              onChange={handleQuickSplitChange}
              onAddCustom={addCustom}
              showMembersCard={false}
              showTotalCard
              compactTotal={false}
              onEditBill={() => navigate(`${BASE}/split/${quickSplit.id}`)}
            />
            <div className="sb-split-inline-acts">
              <Button
                kind="ghost"
                onClick={() => navigate(`${BASE}/split/${quickSplit.id}`, { state: { view: 'request' } })}
              >
                <ReceiptText size={17} />
                查看收款单
              </Button>
              <Button onClick={() => navigate(`${BASE}/split`)}>
                <Users size={17} />
                新建分账
              </Button>
            </div>
          </div>
        )}

        {/* 流式操作胶囊（随内容滚到底部出现） */}
        {tab !== 'split' && (
          <div className="sb-bottom-bar sb-bottom-dual">
            <Button kind="ghost" onClick={() => navigate(`${BASE}/scan`)}>
              <Camera size={18} />
              拍小票
            </Button>
            <Button onClick={() => navigate(`${BASE}/add`)}>
              <PencilLine size={18} />
              记一笔
            </Button>
          </div>
        )}
      </div>

      {sheet === 'entries' && list && (
        <LedgerSheet
          title="全部账目"
          subtitle={`${monthText(month)} · 共 ${list.length} 笔`}
          onClose={() => setSheet(undefined)}
        >
          <GroupedEntries list={list} />
        </LedgerSheet>
      )}

      {sheet === 'tips' && sum && (
        <LedgerSheet title="省钱建议" subtitle={monthText(month)} onClose={() => setSheet(undefined)}>
          <AdviceCard s={sum} />
        </LedgerSheet>
      )}

      {sheet === 'month' && (
        <LedgerSheet title="选择月份" subtitle="拨动滚轮快速切换年月" onClose={() => setSheet(undefined)}>
          <MonthWheelPicker month={month} maxMonth={thisMonth} onConfirm={selectMonth} />
        </LedgerSheet>
      )}
    </div>
  );
}

function EntriesSkeleton() {
  return (
    <Skeleton className="sb-people-list">
      {[1, 2, 3, 4].map((id) => (
        <div key={id} className="sb-person-row">
          <Sk w={42} h={42} r={21} />
          <div className="sb-person-meta">
            <Sk w="55%" h={15} r={5} />
            <Sk w="35%" h={12} r={4} style={{ marginTop: 6 }} />
          </div>
          <Sk w={76} h={34} r={17} />
        </div>
      ))}
    </Skeleton>
  );
}

function GroupedEntries({ list }: { list: Entry[] }) {
  const days: [string, Entry[]][] = [];
  for (const e of list) {
    const last = days[days.length - 1];
    if (last && last[0] === e.spent_on) last[1].push(e);
    else days.push([e.spent_on, [e]]);
  }
  return (
    <div className="sb-grouped-sheet">
      {days.map(([day, rows]) => {
        const out = rows.filter((e) => e.kind === 'expense').reduce((n, e) => n + e.amount_fen, 0);
        return (
          <section key={day} className="sb-day-group">
            <div className="sb-day-head">
              <span>{dayText(day)}</span>
              {out > 0 && <span>支出 ¥{formatFenFixed(out)}</span>}
            </div>
            <div className="sb-day-rows">
              {rows.map((e) => (
                <EntryRow key={e.id} e={e} />
              ))}
            </div>
          </section>
        );
      })}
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
    <div className="sb-advice-wrap">
      {advice && (
        <div className="sb-advice-head">
          <span className="sb-muted">按 {advice.entries} 笔支出生成</span>
          <Pill tone="gray">{advice.label}</Pill>
        </div>
      )}
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <p className="sb-muted">正在读取建议…</p>
      ) : advice ? (
        <>
          <ol className="sb-tips-list">
            {advice.tips.map((t, i) => (
              <li key={t.title} className="sb-tip-item">
                <span
                  className="sb-tip-num"
                  style={{ background: hueOf(['food', 'transport', 'daily'][i] ?? 'other') }}
                >
                  {i + 1}
                </span>
                <div>
                  <b>{t.title}</b>
                  <p>{t.detail}</p>
                </div>
              </li>
            ))}
          </ol>
          <Button kind="ghost" block disabled={busy} loading={busy} onClick={run}>
            <Sparkles size={16} />
            {busy ? '正在重新生成…' : '重新生成建议'}
          </Button>
        </>
      ) : (
        <div className="sb-advice-empty">
          <p className="sb-muted">
            {enough
              ? 'AI 会结合本月账目，给出 3 条实在的家庭省钱建议。'
              : `这个月至少记 ${ADVICE_MIN} 笔支出，AI 才能给出建议。`}
          </p>
          <Button block disabled={!enough} loading={busy} onClick={run}>
            <Sparkles size={17} />
            {busy ? '正在看账…' : '生成省钱建议'}
          </Button>
        </div>
      )}
    </div>
  );
}
