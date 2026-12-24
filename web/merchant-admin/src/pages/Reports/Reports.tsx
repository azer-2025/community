import { useState } from 'react';
import { getReport, type Report, type ReportKind } from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import { Card, Empty, Loading, PageHead, Segmented, useLoad, useToast } from '../../components';
import { money, shortDay, today } from '../../money';
import { useSession } from '../../session';
import './reports.css';

export default function Reports() {
  const { me } = useSession();
  const toast = useToast();
  const [kind, setKind] = useState<ReportKind>('day');
  const [day, setDay] = useState(today());
  const [storeId, setStoreId] = useState<number | undefined>();

  const [report, reload, error] = useLoad(() => getReport(kind, day, storeId), [kind, day, storeId]);
  useShopLive(reload);

  if (!report) {
    if (error)
      return (
        <div className="page">
          <PageHead title="经营报告" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  const max = Math.max(1, ...report.trend.map((x) => x.revenue_fen));

  const copy = () => {
    navigator.clipboard
      ?.writeText(report.text)
      .then(() => toast('报告文字已复制'))
      .catch(() => toast('浏览器没有允许复制，请手动选中', 'err'));
  };

  return (
    <div className="page">
      <PageHead
        title="经营报告"
        sub={`${report.label} · 周边好店订单 ${report.shop.orders} 单，收银数据 ${report.pos.orders} 单（导入和手工录）；真实订单和收银数据变化会自动刷新。`}
        actions={
          <>
            {me.merchant.store_list.length > 1 && (
              <select
                className="input sm"
                value={storeId ?? ''}
                onChange={(e) => setStoreId(e.target.value ? Number(e.target.value) : undefined)}
              >
                <option value="">全部门店</option>
                {me.merchant.store_list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <input
              className="input sm"
              type="date"
              value={day}
              max={today()}
              onChange={(e) => setDay(e.target.value)}
            />
            <button className="btn" onClick={reload}>
              刷新
            </button>
          </>
        }
      />

      <div className="toolbar">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'day', label: '日报' },
            { value: 'week', label: '周报' },
            { value: 'month', label: '月报' },
          ]}
        />
      </div>

      <div className="stats">
        <div className="stat">
          <span className="stat-label">营业额</span>
          <strong>{money(report.revenue_fen)}</strong>
          <span className="stat-foot">
            周边好店 {money(report.shop.revenue_fen)} · 收银 {money(report.pos.revenue_fen)}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">订单数</span>
          <strong>
            {report.orders}
            <small>单</small>
          </strong>
          <span className="stat-foot">
            周边好店 {report.shop.orders} · 收银 {report.pos.orders}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">平均每单</span>
          <strong>{money(report.avg_fen)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">报告期间</span>
          <strong className="report-period">{report.label}</strong>
          <span className="stat-foot">
            {report.start}～{report.end}
          </span>
        </div>
      </div>

      <Cost compare={report.compare} />

      <div className="grid-2-1">
        <Card title="趋势">
          {report.trend.length === 0 ? (
            <Empty>这段时间还没有数据</Empty>
          ) : (
            <div className="bars">
              {report.trend.map((x) => (
                <div className="bar-col" key={x.day}>
                  <div className="bar-track">
                    <div className="bar" style={{ height: `${Math.max(4, (x.revenue_fen / max) * 100)}%` }}>
                      <span className="bar-num">{money(x.revenue_fen)}</span>
                      <div className="bar-stack">
                        <i className="b-ai" style={{ flexGrow: 1 }} />
                      </div>
                    </div>
                  </div>
                  <span className="bar-label">{shortDay(x.day)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="卖得最好" pad={false}>
          {report.top.length === 0 ? (
            <Empty>还没有商品数据</Empty>
          ) : (
            <ul className="list">
              {report.top.slice(0, 8).map((t) => (
                <li key={t.name}>
                  <div className="list-main">
                    <strong>{t.name}</strong>
                    <span>
                      {t.qty} 件 · {money(t.amount_fen)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {report.stores.length > 0 && (
        <Card title="分门店" pad={false}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>门店</th>
                  <th className="r">营业额</th>
                  <th className="r">单数</th>
                  <th className="r">平均每单</th>
                </tr>
              </thead>
              <tbody>
                {report.stores.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                    </td>
                    <td className="r">{money(s.revenue_fen)}</td>
                    <td className="r">{s.orders}</td>
                    <td className="r">{money(s.avg_fen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {(report.notes.length > 0 || report.advice.length > 0) && (
        <Card title="说明与建议">
          {report.notes.length > 0 && (
            <>
              <h3 className="report-sub">口径说明</h3>
              <ul className="report-list">
                {report.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
          {report.advice.length > 0 && (
            <>
              <h3 className="report-sub">经营建议</h3>
              <ul className="report-list">
                {report.advice.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <Card
        title="报告文字"
        extra={
          <button className="btn sm" onClick={copy}>
            复制
          </button>
        }
      >
        <p className="report-text">{report.text}</p>
      </Card>
    </div>
  );
}

function Cost({ compare }: { compare: Report['compare'] }) {
  return (
    <Card title="和之前比" pad={false}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>对比</th>
              <th className="r">营业额</th>
              <th className="r">单数</th>
              <th className="r">平均每单</th>
              <th className="r">之前营业额</th>
              <th className="r">之前单数</th>
            </tr>
          </thead>
          <tbody>
            {compare.map((c) => (
              <tr key={c.label}>
                <td>{c.label}</td>
                <td className={`r${c.revenue_pct !== null && c.revenue_pct < 0 ? ' red' : ''}`}>
                  {c.revenue_pct === null ? '—' : `${c.revenue_pct > 0 ? '+' : ''}${c.revenue_pct}%`}
                </td>
                <td className={`r${c.orders_pct !== null && c.orders_pct < 0 ? ' red' : ''}`}>
                  {c.orders_pct === null ? '—' : `${c.orders_pct > 0 ? '+' : ''}${c.orders_pct}%`}
                </td>
                <td className={`r${c.avg_pct !== null && c.avg_pct < 0 ? ' red' : ''}`}>
                  {c.avg_pct === null ? '—' : `${c.avg_pct > 0 ? '+' : ''}${c.avg_pct}%`}
                </td>
                <td className="r">{money(c.before.revenue_fen)}</td>
                <td className="r">{c.before.orders}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
