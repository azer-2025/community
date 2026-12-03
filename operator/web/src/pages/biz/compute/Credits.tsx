import { useState } from 'react';
import { api } from '../../../api/client';
import { Card, Empty, Loading, useLoad } from '../../../components/ui';

/** 已开通积分账户的商户 + 余额（D-248） */
interface CreditMerchant {
  merchant_id: number;
  name: string;
  balance: number;
}

/**
 * 商户 AI 积分：看谁开通了、余额多少，能开通账户和送分。
 * 开通是有意义的动作——没开通的商户不参与计费（D-248 的兜底）。
 */
export default function Credits() {
  const [q, setQ] = useState('');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [amount, setAmount] = useState(500);
  const [days, setDays] = useState(365);
  const [target, setTarget] = useState<number | null>(null);
  const { data, error } = useLoad(
    () => api<CreditMerchant[]>(`/api/pricing/credit/merchants${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    [q, version],
  );

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
      setMsg(ok);
      setVersion((v) => v + 1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const head = (
    <>
      商户 AI 积分 <span className="tag soft">真实数据</span>
    </>
  );
  return (
    <>
      <Card
        title={head}
        hint="没开通的商户不参与计费；开通后才开始按动作扣分"
        extra={
          <input
            className="input w-auto"
            placeholder="搜商户名"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="搜商户名"
          />
        }
        flush
      >
        {error ? (
          <div className="notice-bar danger">没取到：{error}</div>
        ) : !data ? (
          <Loading />
        ) : data.length === 0 ? (
          <Empty>还没有商户开通积分</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>商户</th>
                  <th className="num">余额（分）</th>
                  <th className="num">折合</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.map((m) => (
                  <tr key={m.merchant_id}>
                    <td className="nowrap">{m.name}</td>
                    <td className="num">{m.balance}</td>
                    <td className="num muted">¥{(m.balance / 100).toFixed(2)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => setTarget(target === m.merchant_id ? null : m.merchant_id)}
                      >
                        {target === m.merchant_id ? '收起' : '送分'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {target !== null && (
        <Card title={`给商户 #${target} 送分`} hint="补偿、活动用；默认 365 天有效">
          <div className="row gap">
            <label className="muted small">
              分数
              <input
                className="input w-auto"
                type="number"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </label>
            <label className="muted small">
              有效天数
              <input
                className="input w-auto"
                type="number"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || amount <= 0}
              onClick={() =>
                act(
                  () =>
                    api('/api/pricing/credit/grant', { method: 'POST', json: { merchant_id: target, amount, days } }),
                  `已给商户 #${target} 送 ${amount} 分`,
                )
              }
            >
              确认送出
            </button>
          </div>
          {msg && <div className="notice-bar">{msg}</div>}
          {err && <div className="notice-bar danger">{err}</div>}
        </Card>
      )}

      <Card title="开通积分账户" hint="商户提交流程通过后，运营在这里开通；开通后他的 AI 调用才开始扣分">
        <div className="row gap">
          <label className="muted small">
            商户 ID
            <input
              className="input w-auto"
              type="number"
              value={target ?? ''}
              onChange={(e) => setTarget(Number(e.target.value))}
              placeholder="如 12"
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !target}
            onClick={() =>
              act(
                () => api('/api/pricing/credit/open', { method: 'POST', json: { merchant_id: target } }),
                `商户 #${target} 已开通积分`,
              )
            }
          >
            开通
          </button>
        </div>
        {msg && <div className="notice-bar">{msg}</div>}
        {err && <div className="notice-bar danger">{err}</div>}
      </Card>
    </>
  );
}
