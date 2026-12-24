import { ArrowLeft, Coins, Crown, ReceiptText, ScrollText } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { type Payment, yuan } from '../pay/api';
import { PaySheet } from '../pay/PaySheet';
import { keyForPoints } from './confirm';

type Entry = {
  id: number;
  kind: string;
  title: string;
  amount: number;
  remaining: number;
  created: string;
  expires: string | null;
  tokens: [number, number] | null;
  job: string | null;
};
type Pack = { sku: string; title: string; months: number; points: number; fen: number; gift: number; seats: number };
type Account = {
  balance: number;
  batches: Entry[];
  entries: Entry[];
  next: number | null;
  prices: { title: string; code: string; price: number }[];
  packages: Pack[];
  mock: boolean;
  payable: boolean;
  plan: { title: string; expires: string; seats: number } | null;
  members: { id: number; name: string }[];
};
const base = '/api/resident/points';
const date = (v: string) => new Date(v).toLocaleString('zh-CN', { hour12: false });
const labels: Record<string, string> = {
  hold: '预留中',
  released: '已释放，未扣分',
  consume: '已扣分',
  topup: '已到账',
  gift: '赠送',
  member: '会员发放',
  plan: '已开通',
  share: '已分配',
  family: '已收到',
  free: '免费额度',
  expire: '已到期',
};
const tabs = [
  ['收支明细', ReceiptText],
  ['计费标准', ScrollText],
  ['会员与充值', Crown],
] as const;
export default function Wallet() {
  const nav = useNavigate();
  const [data, set] = useState<Account>();
  const [tab, select] = useState(0);
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const [pay, paying] = useState<Payment>();
  const [annual, cycle] = useState(false);
  const [filter, choose] = useState('all');
  const [member, person] = useState('');
  const [qty, setQty] = useState('');
  const load = useCallback(async (before?: number) => {
    fail('');
    try {
      const res = await api<Account>(base + (before ? '?before=' + before : ''));
      set((old) => (before && old ? { ...res, entries: [...old.entries, ...res.entries] } : res));
    } catch (e) {
      fail((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
  useEffect(() => {
    if (!data?.entries.some((e) => e.kind === 'hold')) return;
    const timer = window.setTimeout(() => void load(), 15000);
    return () => window.clearTimeout(timer);
  }, [data, load]);
  async function order(product: Pack) {
    lock(true);
    fail('');
    try {
      paying(await api<Payment>(base + '/orders', { method: 'POST', json: { sku: product.sku, key: keyForPoints() } }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function share() {
    if (
      !window.confirm(
        '确认分配 ' +
          qty +
          ' 分给 ' +
          data?.members.find((x) => x.id === Number(member))?.name +
          '？分配后本期不可收回。',
      )
    )
      return;
    lock(true);
    try {
      await api(base + '/share', {
        method: 'POST',
        json: { member: Number(member), points: Number(qty), key: keyForPoints() },
      });
      setQty('');
      choose('all');
      select(0);
      await load();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const rows =
    data?.entries.filter((e) => filter === 'all' || (filter === 'consume' ? e.kind === 'consume' : e.amount > 0)) || [];
  return (
    <>
      <main className="pt-page">
        <header>
          <button
            type="button"
            aria-label="返回"
            onClick={() => (window.history.state?.idx ? nav(-1) : nav('/demo/mine', { replace: true }))}
          >
            <ArrowLeft size={21} />
          </button>
          <h1>积分与会员</h1>
          <button type="button" onClick={() => void load()}>
            刷新
          </button>
        </header>
        {error && (
          <p className="pt-error" role="alert">
            {error}
          </p>
        )}
        {!data && !error && <p>正在核对账户…</p>}
        {data && (
          <>
            <section className="pt-card">
              <Coins size={76} aria-hidden="true" />
              <span>可用积分</span>
              <strong>{data.balance.toLocaleString('zh-CN', { maximumFractionDigits: 3 })}</strong>
              <div>
                {data.plan
                  ? data.plan.title + '　' + date(data.plan.expires).split(' ')[0] + ' 到期'
                  : '普通用户　每月 100 分'}
              </div>
              <details>
                <summary>额度来源与到期时间</summary>
                {data.batches.length ? (
                  data.batches.map((b) => (
                    <p key={b.id}>
                      {b.title}　{b.remaining} 分<br />
                      {b.expires ? date(b.expires) + ' 到期' : '长期有效'}
                    </p>
                  ))
                ) : (
                  <p>本期额度已用完</p>
                )}
              </details>
            </section>
            <nav>
              {tabs.map(([t, Icon], i) => (
                <button key={t} type="button" aria-pressed={tab === i} onClick={() => select(i)}>
                  <Icon size={17} />
                  {t}
                </button>
              ))}
            </nav>
            {tab === 0 && (
              <section>
                <div className="pt-options">
                  {[
                    ['all', '全部'],
                    ['consume', 'AI 扣款'],
                    ['income', '到账'],
                  ].map(([id, title]) => (
                    <button type="button" aria-pressed={filter === id} key={id} onClick={() => choose(id)}>
                      {title}
                    </button>
                  ))}
                </div>
                <div className="pt-paper">
                  {rows.map((e) => (
                    <details key={e.id}>
                      <summary>
                        <span>
                          {e.title}
                          <small>
                            {labels[e.kind]}　{date(e.created)}
                          </small>
                        </span>
                        <b className={e.amount > 0 ? 'pt-plus' : ''}>
                          {e.amount > 0 ? '+' : ''}
                          {e.amount} 分
                        </b>
                      </summary>
                      <p>
                        流水号 #{e.id}　{labels[e.kind]}
                        {e.expires ? '　有效至 ' + date(e.expires) : ''}
                      </p>
                      {e.tokens && (
                        <p>
                          输入 {e.tokens[0]} / 输出 {e.tokens[1]} Token
                        </p>
                      )}
                      {e.kind === 'hold' && (
                        <p>
                          {e.job
                            ? '作品生成成功后扣分，失败自动释放。'
                            : '任务结束后按结果结算，超过 10 分钟未完成将释放。'}
                        </p>
                      )}
                    </details>
                  ))}
                  {!rows.length && <p>当前记录中没有此类流水</p>}
                </div>
                {data.next && (
                  <button
                    className="pt-more"
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      lock(true);
                      await load(data.next || undefined);
                      lock(false);
                    }}
                  >
                    加载更早记录
                  </button>
                )}
              </section>
            )}
            {tab === 1 && (
              <section className="pt-paper">
                <h2>AI 服务计费</h2>
                <p>
                  1 元对应 100 积分。对话和翻译按实际用量结算，输入 1 个 Token 计 1，输出计 4，每 1,000 标准 Token 扣 1
                  分。无用量回执不扣分。
                </p>
                <p>其余按次收费，失败释放预留。优先使用先到期的额度。积分不能用于提现、商品交易或抵扣物业费。</p>
                {data.prices.map((x) => (
                  <div className="pt-line" key={x.code}>
                    <span>{x.title}</span>
                    <b>
                      {['translate', 'chat'].includes(x.code) ? '每次最多 ' : ''}
                      {x.price} 分
                    </b>
                  </div>
                ))}
              </section>
            )}
            {tab === 2 && (
              <section>
                <p className="pt-info">
                  {data.mock
                    ? '当前为模拟支付，不会扣除真实资金。'
                    : data.payable
                      ? '支持微信支付，付款成功后立即生效。'
                      : '购买渠道暂未开通，可先使用已有额度。'}
                </p>
                {data.plan && data.plan.seats > 1 && (
                  <div className="pt-paper">
                    <h2>家庭额度分配</h2>
                    <p>仅可分配给已绑定的同户成员，额度随本期会员积分到期。含本人最多 {data.plan.seats} 人。</p>
                    {data.members.length ? (
                      <>
                        <select aria-label="选择家人" value={member} onChange={(e) => person(e.target.value)}>
                          <option value="">选择家人</option>
                          {data.members.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="分配积分"
                          type="number"
                          min="1"
                          placeholder="分配额度"
                          value={qty}
                          onChange={(e) => setQty(e.target.value)}
                        />
                        <button
                          className="pt-primary"
                          type="button"
                          disabled={!member || !Number.isInteger(Number(qty)) || Number(qty) <= 0 || busy}
                          onClick={share}
                        >
                          确认分配
                        </button>
                      </>
                    ) : (
                      <p>暂无可选同户成员</p>
                    )}
                  </div>
                )}
                <div className="pt-options">
                  <button type="button" aria-pressed={!annual} onClick={() => cycle(false)}>
                    月卡
                  </button>
                  <button type="button" aria-pressed={annual} onClick={() => cycle(true)}>
                    年卡
                  </button>
                </div>
                <div className="pt-paper">
                  {data.packages
                    .filter((x) => x.months === (annual ? 12 : 1))
                    .map((x) => (
                      <button
                        type="button"
                        className="pt-line"
                        key={x.sku}
                        disabled={!data.payable || busy || !!data.plan}
                        onClick={() => order(x)}
                      >
                        <span>
                          {x.title}
                          <small>
                            每月 {x.points} 分　{x.seats} 人
                          </small>
                        </span>
                        <b>¥{yuan(x.fen)}</b>
                      </button>
                    ))}
                  <p>首期额度包含本月已发的 100 免费分。年卡分 12 期发放，当期未用额度不结转，不自动续费。</p>
                </div>
                <h2>积分充值</h2>
                <div className="pt-packs">
                  {data.packages
                    .filter((x) => !x.months)
                    .map((x) => (
                      <button type="button" key={x.sku} disabled={!data.payable || busy} onClick={() => order(x)}>
                        <b>¥{yuan(x.fen)}</b>
                        <small>
                          {x.points} 分{x.gift ? ' + 赠 ' + x.gift + ' 分' : ''}
                        </small>
                      </button>
                    ))}
                </div>
                <p>本金长期有效，充值赠分 90 天内有效。</p>
              </section>
            )}
          </>
        )}
      </main>
      {pay && (
        <PaySheet
          payment={pay}
          onClose={() => paying(undefined)}
          onPaid={() => {
            paying(undefined);
            select(0);
            choose('all');
            void load();
          }}
        />
      )}
    </>
  );
}
