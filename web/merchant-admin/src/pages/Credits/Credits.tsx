import { getCredits } from '../../api/credits';
import { Card, Empty, Loading, PageHead, useLoad } from '../../components';
import { fmtTime } from '../../format';
import './credits.css';

export default function Credits() {
  const [data, reload, error] = useLoad(getCredits, []);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="AI 积分" />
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

  return (
    <div className="page">
      <PageHead
        title="AI 积分"
        sub="AI 店长对话、营销文案、配图等会消耗积分；积分用完时，经营、接单、商品这些免费功能照常可用。"
        actions={
          <button className="btn" onClick={reload}>
            刷新
          </button>
        }
      />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">当前余额</span>
          <strong>
            {data.balance}
            <small>积分</small>
          </strong>
          <span className="stat-foot">未过期的批次之和</span>
        </div>
        <div className="stat">
          <span className="stat-label">有效批次</span>
          <strong>
            {data.batches.length}
            <small>批</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">最近流水</span>
          <strong>
            {data.ledger.length}
            <small>条</small>
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">余额状态</span>
          <strong>{data.balance > 0 ? '可用' : '已用完'}</strong>
        </div>
      </div>

      <Card title="积分批次" pad={false}>
        {data.batches.length === 0 ? (
          <Empty>现在没有可用的积分批次</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>批次</th>
                  <th>来源</th>
                  <th className="r">原始积分</th>
                  <th className="r">剩余</th>
                  <th>到期时间</th>
                </tr>
              </thead>
              <tbody>
                {data.batches.map((b) => (
                  <tr key={b.id}>
                    <td>#{b.id}</td>
                    <td>{b.kind}</td>
                    <td className="r">{b.amount}</td>
                    <td className="r">
                      <b>{b.remaining}</b>
                    </td>
                    <td>{b.expires_at ? fmtTime(b.expires_at, true) : '不过期'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="积分流水" pad={false}>
        {data.ledger.length === 0 ? (
          <Empty>还没有积分流水</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>类型</th>
                  <th>动作</th>
                  <th className="r">增减</th>
                  <th>状态</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {data.ledger.map((l) => (
                  <tr key={l.id}>
                    <td className="nowrap">{fmtTime(l.at, true)}</td>
                    <td>{l.kind}</td>
                    <td>{l.action || <span className="muted">—</span>}</td>
                    <td className={`r${l.delta < 0 ? ' red' : ''}`}>
                      {l.delta > 0 ? '+' : ''}
                      {l.delta}
                    </td>
                    <td>{l.status}</td>
                    <td>{l.note || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
