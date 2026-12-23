import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import {
  checkRecon,
  confirmSettlement,
  getRecon,
  getSettlements,
  getWallet,
  type PayMode,
  putStoreMoney,
  type ReconRow,
  refreshSettlement,
  type Settlement,
  type StoreMoney,
  type Wallet as WalletData,
} from '../../api/shop';
import { Badge, Card, Empty, Field, Loading, Modal, PageHead, Presence, Segmented, useToast } from '../../components';
import { md, money } from '../../money';
import './money.css';

type Tab = 'wallet' | 'recon' | 'settle';
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : '操作没有成功');
const cycleName: Record<string, string> = { day: '按天结', week: '按周结', month: '按月结' };

export default function Money() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('wallet');
  const [data, setData] = useState<WalletData | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<StoreMoney | null>(null);

  const load = () =>
    getWallet().then(
      (d) => {
        setData(d);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: 首次挂载时拉一次，刷新由按钮触发
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="结算" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={load}>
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
        title="结算"
        sub="线上收款、对账和结算都在这里。现在线上支付只有模拟通道，线下收款不经过平台，也不抽佣金。"
        actions={
          <button className="btn" onClick={load}>
            刷新
          </button>
        }
      />

      <div className="stats">
        <div className="stat">
          <span className="stat-label">线上实收</span>
          <strong>{money(data.paid_fen)}</strong>
          <span className="stat-foot">
            {data.orders} 单 · 退款 {money(data.refund_fen)}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">待结算</span>
          <strong>{money(data.unsettled_fen)}</strong>
          <span className="stat-foot">完成但还没进结算单</span>
        </div>
        <div className="stat">
          <span className="stat-label">已打给店里</span>
          <strong>{money(data.paid_out_fen)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">对账有差异</span>
          <strong className={data.diff_days ? 'red' : ''}>{data.diff_days} 天</strong>
          <span className="stat-foot">差 1 分也标红</span>
        </div>
      </div>

      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'wallet', label: '收款' },
            { value: 'recon', label: `对账${data.diff_days ? ` ${data.diff_days}` : ''}` },
            { value: 'settle', label: '结算' },
          ]}
        />
      </div>

      {tab === 'wallet' && (
        <Card title="门店收款设置" pad={false}>
          {!data.online && (
            <p className="money-tip">
              现在门店都是线下付（取货、送到时付），平台收不到钱，也就没有对账和结算。想让居民下单就付，把门店的收银方式改成线上付。
            </p>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>门店</th>
                  <th>收银方式</th>
                  <th>平台佣金</th>
                  <th>结算周期</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.stores.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                    </td>
                    <td>
                      <Badge tone={s.pay_mode === 'online' ? 'green' : 'gray'}>{s.pay_mode_name}</Badge>
                    </td>
                    <td>
                      {s.commission_bp_set ? `${s.commission_bp / 100}%` : `默认 ${data.commission_default_bp / 100}%`}
                    </td>
                    <td>{s.settle_cycle_name}</td>
                    <td>
                      <button className="btn sm" onClick={() => setEditing(s)}>
                        修改
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="money-note">
            平台佣金默认 {data.commission_default_bp / 100}%，最多 {data.commission_max_bp / 100}
            %；只对线上收到的钱抽，线下付的不抽。改佣金只影响还没结算的，已经出的结算单不动。
          </p>
        </Card>
      )}

      {tab === 'recon' && <ReconPanel stores={data.stores} />}
      {tab === 'settle' && <SettlePanel stores={data.stores} onChanged={load} />}

      <Presence>
        {editing && (
          <StoreMoneyForm
            store={editing}
            data={data}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              toast('收款设置已保存');
              load();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function StoreMoneyForm({
  store,
  data,
  onClose,
  onSaved,
}: {
  store: StoreMoney;
  data: WalletData;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [payMode, setPayMode] = useState<PayMode>(store.pay_mode);
  const [cycle, setCycle] = useState<string>(store.settle_cycle);
  const [commission, setCommission] = useState(store.commission_bp_set ? String(store.commission_bp / 100) : '');
  const [busy, setBusy] = useState(false);

  const save = () => {
    const bp = commission.trim() === '' ? undefined : Math.round(Number(commission) * 100);
    if (bp !== undefined && (!Number.isFinite(bp) || bp < 0 || bp > data.commission_max_bp)) {
      toast(`佣金填 0～${data.commission_max_bp / 100}%`, 'err');
      return;
    }
    setBusy(true);
    putStoreMoney(store.id, {
      pay_mode: payMode,
      settle_cycle: cycle,
      ...(bp === undefined ? { clear_commission: true } : { commission_bp: bp }),
    }).then(
      () => {
        setBusy(false);
        onSaved();
      },
      (e: unknown) => {
        setBusy(false);
        toast(errorText(e), 'err');
      },
    );
  };

  return (
    <Modal
      title={`${store.name} · 收款设置`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="money-form">
        <Field label="收银方式">
          <select className="input" value={payMode} onChange={(e) => setPayMode(e.target.value as PayMode)}>
            <option value="offline">线下付（取货 / 送到时付）</option>
            <option value="online">线上付（下单时付）</option>
          </select>
        </Field>
        <Field label="结算周期">
          <select className="input" value={cycle} onChange={(e) => setCycle(e.target.value)}>
            <option value="day">按天结</option>
            <option value="week">按周结</option>
            <option value="month">按月结</option>
          </select>
        </Field>
        <Field
          label="平台佣金（%）"
          hint={`留空用默认 ${data.commission_default_bp / 100}%，最多 ${data.commission_max_bp / 100}%`}
        >
          <input
            className="input"
            inputMode="decimal"
            placeholder={`默认 ${data.commission_default_bp / 100}`}
            value={commission}
            onChange={(e) => setCommission(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <p className="muted small">
          线上付：居民下单时付钱，付了店里才能接单；取消原路全额退。线下付：取货、送到时收钱。
        </p>
      </div>
    </Modal>
  );
}

function ReconPanel({ stores }: { stores: StoreMoney[] }) {
  const toast = useToast();
  const [storeId, setStoreId] = useState(stores[0]?.id ?? 0);
  const [rows, setRows] = useState<ReconRow[] | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState<ReconRow | null>(null);
  const [note, setNote] = useState('');

  const load = (id: number) =>
    getRecon(id).then(
      (d) => {
        setRows(d.items);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在选中的门店变化时重新拉对账
  useEffect(() => {
    if (storeId) load(storeId);
  }, [storeId]);

  const checked = (row: ReconRow) => {
    checkRecon(row.id, note).then(
      () => {
        toast('已核对');
        setChecking(null);
        setNote('');
        load(storeId);
      },
      (e: unknown) => toast(errorText(e), 'err'),
    );
  };

  return (
    <>
      <Card title="按天对账" pad={false}>
        <div className="recon-filter">
          <select className="input sm" value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {error ? (
          <Empty>{error}</Empty>
        ) : !rows ? (
          <Empty>正在读…</Empty>
        ) : rows.length === 0 ? (
          <Empty>还没有对账记录</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th className="r">单数</th>
                  <th className="r">平台账</th>
                  <th className="r">渠道到账</th>
                  <th className="r">退款</th>
                  <th className="r">差额</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.day}</td>
                    <td className="r">{r.orders}</td>
                    <td className="r">{money(r.orders_fen)}</td>
                    <td className="r">{money(r.channel_fen)}</td>
                    <td className="r">{money(r.refund_fen)}</td>
                    <td className={`r${r.gap_fen ? ' red' : ''}`}>{money(r.gap_fen)}</td>
                    <td>
                      <Badge tone={r.status === 'ok' ? 'green' : 'red'}>{r.status_name}</Badge>
                      {r.note && <div className="sub">{r.note}</div>}
                    </td>
                    <td>
                      <button
                        className="btn sm"
                        onClick={() => {
                          setChecking(r);
                          setNote(r.check_note || '');
                        }}
                      >
                        {r.status === 'ok' ? '查看' : '核对'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Presence>
        {checking && (
          <Modal
            title={`对账 ${checking.day}`}
            onClose={() => setChecking(null)}
            footer={
              <>
                <button className="btn" onClick={() => setChecking(null)}>
                  关闭
                </button>
                {checking.status === 'diff' && (
                  <button className="btn primary" onClick={() => checked(checking)}>
                    标记已核对
                  </button>
                )}
              </>
            }
          >
            <p className="muted">
              平台账 {money(checking.orders_fen)}，渠道到账 {money(checking.channel_fen)}，差额{' '}
              <b className={checking.gap_fen ? 'red' : ''}>{money(checking.gap_fen)}</b>。
            </p>
            <Field label="核对说明">
              <textarea
                className="input recon-note"
                maxLength={200}
                placeholder="如：差额是渠道手续费，已确认"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </Modal>
        )}
      </Presence>
    </>
  );
}

function SettlePanel({ stores, onChanged }: { stores: StoreMoney[]; onChanged: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Settlement[] | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<Settlement | null>(null);
  const [note, setNote] = useState('');

  const load = () =>
    getSettlements().then(
      (d) => {
        setItems(d.items);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: 首次挂载时拉一次结算单
  useEffect(() => {
    load();
  }, []);

  const refresh = () => {
    const online = stores.filter((s) => s.pay_mode === 'online');
    if (online.length === 0) {
      toast('还没有开线上付的门店，没有要结的钱', 'err');
      return;
    }
    Promise.all(online.map((s) => refreshSettlement(s.id))).then(
      (rs) => {
        const made = rs.flatMap((r) => r.items);
        toast(made.length > 0 ? `算了 ${made.length} 张结算单` : '现在没有该结的钱');
        load();
        onChanged();
      },
      (e: unknown) => toast(errorText(e), 'err'),
    );
  };

  const submit = () => {
    if (!confirming) return;
    confirmSettlement(confirming.id, note).then(
      () => {
        toast('确认了，等平台打款');
        setConfirming(null);
        setNote('');
        load();
        onChanged();
      },
      (e: unknown) => toast(errorText(e), 'err'),
    );
  };

  return (
    <>
      <Card
        title="结算单"
        extra={
          <button className="btn sm" onClick={refresh}>
            算一算该结多少
          </button>
        }
        pad={false}
      >
        {error ? (
          <Empty>{error}</Empty>
        ) : !items ? (
          <Empty>正在读…</Empty>
        ) : items.length === 0 ? (
          <Empty>还没有结算单</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>结算单</th>
                  <th>门店 / 周期</th>
                  <th className="r">实收</th>
                  <th className="r">退款</th>
                  <th className="r">佣金</th>
                  <th className="r">应打给店里</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items
                  .filter((s) => s.status !== 'void')
                  .map((s) => (
                    <tr key={s.id}>
                      <td>{s.no}</td>
                      <td>
                        {s.store}
                        <div className="sub">
                          {md(s.start_day)}～{md(s.end_day)} · {s.orders} 单
                        </div>
                      </td>
                      <td className="r">{money(s.gross_fen)}</td>
                      <td className="r">{money(s.refund_fen)}</td>
                      <td className="r">{money(s.commission_fen)}</td>
                      <td className="r">
                        <b>{money(s.net_fen)}</b>
                      </td>
                      <td>
                        <Badge
                          tone={
                            s.status === 'paid'
                              ? 'green'
                              : s.status === 'calc'
                                ? 'orange'
                                : s.status === 'confirmed'
                                  ? 'blue'
                                  : 'gray'
                          }
                        >
                          {s.status_name}
                        </Badge>
                      </td>
                      <td>
                        {s.status === 'calc' ? (
                          <button
                            className="btn sm"
                            onClick={() => {
                              setConfirming(s);
                              setNote(s.note || '');
                            }}
                          >
                            确认
                          </button>
                        ) : (
                          <span className="muted small">{s.pay_ref || '—'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="money-note">
        线上收到的钱扣掉退款和平台佣金，就是该打给店里的。商户确认后平台打款；打款后的结算单不能再改。应结不到 1
        元先攒着，下期一起结；订单完成后压 {cycleName[stores[0]?.settle_cycle ?? 'day']}。
      </p>
      <Presence>
        {confirming && (
          <Modal
            title={`确认结算单 ${confirming.no}`}
            onClose={() => setConfirming(null)}
            footer={
              <>
                <button className="btn" onClick={() => setConfirming(null)}>
                  取消
                </button>
                <button className="btn primary" onClick={submit}>
                  确认，等平台打款
                </button>
              </>
            }
          >
            <p className="muted">
              应打给店里 <b>{money(confirming.net_fen)}</b>，确认后平台会打款；打款后的结算单不能再改。
            </p>
            <Field label="备注" hint="有异议就写在这里，平台会看到">
              <textarea
                className="input recon-note"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </Modal>
        )}
      </Presence>
    </>
  );
}
