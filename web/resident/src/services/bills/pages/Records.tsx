import { ChevronRight, Download } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, DateField, Emoji, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, downloadPayments, getPayments, money } from '../api';

const FILTER_DATE = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Shanghai',
});

/** 缴费记录骨架：一张卡里三条记录（费用名、时间 · 谁缴 · 几笔、金额） */
function RecordsSkeleton() {
  return (
    <Skeleton>
      <ul className="r-card bl-list">
        {[120, 72, 150].map((w) => (
          <li key={w} className="bl-row">
            <span className="bl-main">
              <span className="bl-t">
                <Sk w={w} h={17} />
                <Sk w={190} h={13} style={{ marginTop: 3 }} />
              </span>
              <Sk w={76} h={17} />
            </span>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

/** 缴费记录（A3-53）：本户线上缴过的，家人缴的也在；每条点进去是电子收据。 */
export default function Records() {
  const [params, setParams] = useSearchParams();
  const start = params.get('start') ?? '';
  const end = params.get('end') ?? '';
  const range = new URLSearchParams();
  if (start) range.set('start', start);
  if (end) range.set('end', end);
  const query = range.size ? `?${range.toString()}` : '';
  return (
    <FilteredRecords
      key={query}
      start={start}
      end={end}
      query={query}
      onFilter={(next) => setParams(next, { replace: true })}
    />
  );
}

function FilteredRecords({
  start,
  end,
  query,
  onFilter,
}: {
  start: string;
  end: string;
  query: string;
  onFilter: (range: URLSearchParams) => void;
}) {
  const [list, reload, error] = useLoad(() => getPayments(query), [query]);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const total = list?.reduce((sum, payment) => sum + payment.amount_fen, 0) ?? 0;
  const items = list?.reduce((sum, payment) => sum + payment.items.length, 0) ?? 0;

  const download = async () => {
    setExporting(true);
    setExportMessage('');
    try {
      await downloadPayments(query);
      setExportMessage('已下载生活缴费报表');
    } catch (e) {
      setExportMessage(e instanceof Error ? e.message : '报表下载失败，请重试');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="r-page bl">
      <NavBar title="缴费记录" />
      <div className="r-scroll bl-scroll">
        <RecordFilters start={start} end={end} onFilter={onFilter} />
        {list && (
          <div className="r-card bl-record-report">
            <p>
              缴费 {list.length} 笔 · 账单 {items} 项 · 实付 ¥{money(total)}
            </p>
            <Button kind="ghost" disabled={!items || Boolean(error)} loading={exporting} onClick={download}>
              <Download size={18} />
              导出报表
            </Button>
            {exportMessage && <p role="status">{exportMessage}</p>}
          </div>
        )}
        {error && <ErrorState message={error} onRetry={reload} />}
        {!list && !error && <RecordsSkeleton />}
        {list && !list.length && (
          <Empty>
            <Emoji e="🧾" size={34} />
            <p>{start || end ? '这段时间没有线上缴费记录' : '还没有线上缴过费'}</p>
            <small>物业前台缴费以纸质收据为准</small>
          </Empty>
        )}
        {list && list.length > 0 && (
          <ul className="r-card bl-list bl-in">
            {list.map((p) => (
              <li key={p.id} className="bl-row">
                <Link to={`${BASE}/receipts/${p.id}`} className="bl-main">
                  <span className="bl-t">
                    <b>{[...new Set(p.items.map((i) => i.fee_type))].join('、')}</b>
                    <small>
                      {p.paid_at && FILTER_DATE.format(new Date(p.paid_at))} · {p.payer}缴 · {p.items.length} 笔
                    </small>
                  </span>
                  <span className="bl-amt">
                    ¥{money(p.amount_fen)}
                    <ChevronRight size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function RecordFilters({
  start,
  end,
  onFilter,
}: {
  start: string;
  end: string;
  onFilter: (params: URLSearchParams) => void;
}) {
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const invalid = Boolean(from && to && from > to);
  return (
    <form
      className="r-card bl-record-filters"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        const next = new URLSearchParams();
        if (from) next.set('start', from);
        if (to) next.set('end', to);
        onFilter(next);
      }}
    >
      <div className="bl-record-dates">
        <div>
          <small>开始日期</small>
          <DateField ariaLabel="开始日期" value={from} onChange={setFrom} clearable />
        </div>
        <div>
          <small>结束日期</small>
          <DateField ariaLabel="结束日期" value={to} onChange={setTo} clearable />
        </div>
      </div>
      {invalid && <p role="alert">开始日期不能晚于结束日期</p>}
      <div className="bl-record-actions">
        <Button type="submit" disabled={invalid}>
          筛选
        </Button>
        <Button
          kind="ghost"
          type="button"
          onClick={() => {
            setFrom('');
            setTo('');
            onFilter(new URLSearchParams());
          }}
        >
          重置
        </Button>
      </div>
      <small>按北京时间筛选{start || end ? '' : '，未筛选时显示最近 50 笔'}</small>
    </form>
  );
}
