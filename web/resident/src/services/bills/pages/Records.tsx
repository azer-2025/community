import { Download, HelpCircle, Home as HomeIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Empty, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { AppleDatePicker } from '../../../components/ApplePickers';
import { BASE, downloadPayments, getPayments, money } from '../api';
import { BillsGlassMenu, BillsHeader, BillsHelpSheet, FeeAvatar } from '../BillsUi';

const FILTER_DATE = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Shanghai',
});

function RecordsSkeleton() {
  return (
    <Skeleton className="bl-list-sk">
      {[120, 84, 142].map((w) => (
        <div key={w} className="bl-row">
          <Sk w={42} h={42} r={999} />
          <span className="bl-row-meta">
            <Sk w={w} h={16} />
            <Sk w={168} h={13} style={{ marginTop: 6 }} />
          </span>
          <Sk w={86} h={34} r={999} />
        </div>
      ))}
    </Skeleton>
  );
}

/** 缴费记录（A3-53）：本户线上缴过的，家人缴的也在；支持按日期筛选、导出报表，每条点进去是电子收据。 */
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
  const navigate = useNavigate();
  const [list, reload, error] = useLoad(() => getPayments(query), [query]);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);

  const total = useMemo(() => (list ?? []).reduce((sum, p) => sum + p.amount_fen, 0), [list]);
  const items = useMemo(() => (list ?? []).reduce((sum, p) => sum + p.items.length, 0), [list]);
  const hasFilter = Boolean(start || end);

  const download = async () => {
    if (!items || error || exporting) return;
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

  const menuItems = [
    {
      key: 'home',
      label: '返回生活缴费',
      icon: <HomeIcon size={16} />,
      onClick: () => navigate(BASE),
    },
    ...(items > 0
      ? [
          {
            key: 'export',
            label: exporting ? '导出中…' : '导出 CSV 报表',
            icon: <Download size={16} />,
            disabled: exporting || Boolean(error),
            onClick: () => {
              void download();
            },
          },
        ]
      : []),
    {
      key: 'help',
      label: '缴费说明',
      icon: <HelpCircle size={16} />,
      dividerBefore: true,
      onClick: () => setHelpOpen(true),
    },
  ];

  return (
    <div className="r-page bl-page">
      <BillsHeader title="缴费记录" right={<BillsGlassMenu items={menuItems} ariaLabel="缴费记录更多操作" />} />
      <div className="r-scroll bl-scroll">
        <RecordFilters start={start} end={end} onFilter={onFilter} />

        {list && (
          <section className="bl-card bl-report-card bl-in" aria-label="线上缴费汇总">
            <div className="bl-report-top">
              <div className="bl-total-info">
                <h2>{hasFilter ? '筛选实付合计' : '累计线上缴费'}</h2>
                <small>
                  缴费 {list.length} 笔 · 账单 {items} 项 · 实付 ¥{money(total)}
                </small>
              </div>
              <span className="bl-total-num sm">
                <i>¥</i>
                <b>{money(total)}</b>
              </span>
            </div>
            <div className="bl-report-foot">
              <button
                type="button"
                className="bl-btn-white-sm"
                disabled={!items || Boolean(error) || exporting}
                onClick={() => {
                  void download();
                }}
              >
                <Download size={15} strokeWidth={2.2} aria-hidden="true" />
                {exporting ? '导出中…' : '导出报表'}
              </button>
              {exportMessage && (
                <p role="status" className="bl-export-msg">
                  {exportMessage}
                </p>
              )}
            </div>
          </section>
        )}

        {error && <ErrorState message={error} onRetry={reload} />}
        {!list && !error && <RecordsSkeleton />}

        {list && !list.length && (
          <Empty>
            <p>{hasFilter ? '这段时间没有线上缴费记录' : '还没有线上缴过费'}</p>
            <small>物业前台缴费以纸质收据为准</small>
          </Empty>
        )}

        {list && list.length > 0 && (
          <>
            <ul className="bl-list bl-in">
              {list.map((p) => {
                const feeTypes = [...new Set(p.items.map((i) => i.fee_type))];
                const leadFee = feeTypes[0] || '生活缴费';
                const statusTone = p.status === 'paid' ? 'is-paid' : p.status === 'unpaid' ? 'is-orange' : 'is-muted';
                const stamp = p.paid_at || p.created_at;
                return (
                  <li key={p.id} className="bl-row">
                    <Link to={`${BASE}/receipts/${p.id}`} className="bl-row-link">
                      <FeeAvatar feeType={leadFee} size={42} muted={p.status === 'closed'} />
                      <span className="bl-row-meta">
                        <b>{feeTypes.join('、') || '生活缴费'}</b>
                        <small>
                          {stamp ? FILTER_DATE.format(new Date(stamp)) : ''} · {p.payer}缴 · {p.items.length} 笔
                        </small>
                      </span>
                      <span className="bl-rec-right">
                        {p.status !== 'paid' && <span className={`bl-status-pill ${statusTone}`}>{p.status_name}</span>}
                        <span className={`bl-amt-pill ${p.status === 'paid' ? 'is-paid' : 'is-muted'}`}>
                          <i>¥</i>
                          {money(p.amount_fen)}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="bl-foot">点击任意记录可查看或核对电子收据。</p>
          </>
        )}
      </div>
      <BillsHelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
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
      className="bl-card bl-filter-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        const next = new URLSearchParams();
        if (from) next.set('start', from);
        if (to) next.set('end', to);
        onFilter(next);
      }}
    >
      <div className="bl-filter-dates">
        <div className="bl-date-field">
          <span>开始日期</span>
          <AppleDatePicker ariaLabel="开始日期" value={from} onChange={setFrom} placeholder="开始日期" />
        </div>
        <div className="bl-date-field">
          <span>结束日期</span>
          <AppleDatePicker ariaLabel="结束日期" value={to} onChange={setTo} placeholder="结束日期" />
        </div>
      </div>
      {invalid && (
        <p role="alert" className="bl-filter-err">
          开始日期不能晚于结束日期
        </p>
      )}
      <div className="bl-filter-actions">
        <button type="submit" className="bl-btn-black bl-btn-sm" disabled={invalid}>
          筛选
        </button>
        <button
          type="button"
          className="bl-btn-white-sm"
          onClick={() => {
            setFrom('');
            setTo('');
            onFilter(new URLSearchParams());
          }}
        >
          重置
        </button>
        <small className="bl-filter-hint">按北京时间{start || end ? '' : ' · 最近 50 笔'}</small>
      </div>
    </form>
  );
}
