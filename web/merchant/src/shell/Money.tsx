import { CircleAlert, CircleCheck, Wallet as WalletIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import {
  checkRecon,
  confirmSettlement,
  getRecon,
  getSettlement,
  getSettlements,
  getWallet,
  type PayMode,
  putStoreMoney,
  type ReconRow,
  refreshSettlement,
  type Settlement,
  type SettlementDetail,
  type StoreMoney,
  type Wallet as WalletData,
} from '../api/shop';
import { fen } from './board';
import { useHome } from './home';
import { SubPage } from './Layout';
import { TONE, tone, useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
/** 「2026-11-26」→「11月26日」 */
const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
/** 万分之几 → 「3%」 */
const pct = (bp: number) => `${bp / 100}%`;
/** 「鲜多多生鲜（东门店）」→「东门店」 */
const short = (store: string) => store.match(/（(.+)）/)?.[1] ?? store;

const CYCLE: Record<string, string> = { day: '按天结', week: '按周结', month: '按月结' };
const SETTLE_TONE: Record<string, string> = {
  calc: TONE.orange,
  confirmed: TONE.blue,
  paying: TONE.blue,
  paid: TONE.green,
  void: TONE.gray,
};

type Tab = 'wallet' | 'recon' | 'settle';

/**
 * 钱袋子（D-235，docs/rules/shop.md「线上支付」「对账」「结算」）：线上收的钱、没对上的日子、该结给店里的钱。
 * 三个分栏：收款（汇总 + 每家门店的收银方式、佣金、结算周期）、对账（按天对）、结算（按周期结）。
 * 店员只看得到自己门店的钱，改设置只有店长能做。
 */
export function Money({ back }: { back: () => void }) {
  const { me } = useHome();
  const owner = me.user.role === 'owner';
  const [tab, setTab] = useState<Tab>('wallet');
  const [data, setData] = useState<WalletData | null>(null);
  const [error, setError] = useState('');
  const [stores, setStores] = useState<StoreMoney[]>([]);

  const load = () =>
    void getWallet().then(
      (d) => {
        setData(d);
        setStores(d.stores);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  useEffect(load, []);

  const patchStore = (s: StoreMoney) => setStores((list) => list.map((x) => (x.id === s.id ? s : x)));

  return (
    <SubPage title="钱袋子" back={back} gray>
      <div className="dm-seg">
        <button className={tab === 'wallet' ? 'on' : ''} onClick={() => setTab('wallet')}>
          收款
        </button>
        <button className={tab === 'recon' ? 'on' : ''} onClick={() => setTab('recon')}>
          对账 {data && data.diff_days > 0 ? <span className="mc-dot">{data.diff_days}</span> : null}
        </button>
        <button className={tab === 'settle' ? 'on' : ''} onClick={() => setTab('settle')}>
          结算
        </button>
      </div>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!data && !error && <div className="dm-empty">正在读…</div>}
      {data && tab === 'wallet' && <WalletTab data={data} stores={stores} owner={owner} onChange={patchStore} />}
      {data && tab === 'recon' && <ReconTab stores={stores} />}
      {data && tab === 'settle' && <SettleTab stores={stores} owner={owner} />}
    </SubPage>
  );
}

/** 结算：一段时间该结给店里的钱，商户确认后平台打款 */
function SettleTab({ stores, owner }: { stores: StoreMoney[]; owner: boolean }) {
  const toast = useToast();
  const [items, setItems] = useState<Settlement[] | null>(null);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<SettlementDetail | null>(null);

  const load = () =>
    void getSettlements().then(
      (d) => {
        setItems(d.items);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  useEffect(load, []);

  const refresh = () => {
    const online = stores.filter((s) => s.pay_mode === 'online');
    if (online.length === 0) {
      toast('还没有开线上付的门店，没有要结的钱');
      return;
    }
    Promise.all(online.map((s) => refreshSettlement(s.id))).then(
      (rs) => {
        const made = rs.flatMap((r) => r.items);
        toast(made.length > 0 ? `算了 ${made.length} 张结算单` : '现在没有该结的钱');
        load();
      },
      (e: unknown) => toast(errorText(e)),
    );
  };

  const put = (s: Settlement) => setItems((list) => list && list.map((x) => (x.id === s.id ? s : x)));

  const pending = (items ?? []).filter((s) => s.status !== 'void');

  return (
    <>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {owner && (
        <button className="dm-btn dm-btn-l dm-full mc-add" onClick={refresh}>
          算一算该结多少
        </button>
      )}
      <p className="mc-cp-tip">
        线上收到的钱扣掉退款和平台佣金，就是该打给店里的。商户确认后平台打款；打款后的结算单不能再改。
      </p>
      <div className="dm-group">
        {!items && !error && <div className="dm-empty">正在读…</div>}
        {items && pending.length === 0 && <div className="dm-empty">还没有结算单</div>}
        {pending.map((s) => (
          <button
            key={s.id}
            className="dm-row"
            onClick={() => getSettlement(s.id).then(setDetail, (e: unknown) => toast(errorText(e)))}
          >
            <span className="dm-tile dm-c" style={tone(SETTLE_TONE[s.status] ?? TONE.gray)}>
              <WalletIcon size={18} />
            </span>
            <span className="dm-tx">
              <b>
                {short(s.store)} · {s.period}
              </b>
              <small>
                实收 {fen(s.gross_fen)} · 佣金 {fen(s.commission_fen)} · {s.orders} 单
              </small>
            </span>
            <span className="mc-cp-r">
              <b>{fen(s.net_fen)}</b>
              <span className={`mc-badge${s.status === 'calc' ? ' off' : ''}`}>{s.status_name}</span>
            </span>
          </button>
        ))}
      </div>
      {detail && (
        <SettlementSheet
          d={detail}
          owner={owner}
          close={() => setDetail(null)}
          onConfirmed={(s) => {
            put(s);
            setDetail(null);
            toast('确认了，等平台打款');
          }}
        />
      )}
    </>
  );
}

function SettlementSheet({
  d,
  owner,
  close,
  onConfirmed,
}: {
  d: SettlementDetail;
  owner: boolean;
  close: () => void;
  onConfirmed: (s: Settlement) => void;
}) {
  const toast = useToast();
  const [note, setNote] = useState(d.note);
  const [busy, setBusy] = useState(false);
  const canConfirm = owner && d.status === 'calc';
  const confirm = () => {
    setBusy(true);
    confirmSettlement(d.id, note)
      .then(onConfirmed, (e: unknown) => toast(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button aria-label="关闭" className="dm-dim on" onClick={close} />
      <div className="dm-sheet mc-sheet">
        <div className="dm-grab-area">
          <div className="dm-grab" />
        </div>
        <h3>{d.no}</h3>
        <p className="mc-cp-when">
          {d.store} · {md(d.start_day)}
          {d.end_day !== d.start_day && `～${md(d.end_day)}`} · {d.status_name}
        </p>
        <div className="mc-cp-nums">
          <span>
            <small>线上实收</small>
            <b>{fen(d.gross_fen)}</b>
          </span>
          <span>
            <small>退款</small>
            <b>{fen(d.refund_fen)}</b>
          </span>
          <span>
            <small>平台佣金</small>
            <b>{fen(d.commission_fen)}</b>
          </span>
          <span>
            <small>应打给店里</small>
            <b>{fen(d.net_fen)}</b>
          </span>
        </div>
        <div className="dm-sec">
          <b>算进来的单</b>
          <span>{d.items.length} 单</span>
        </div>
        <div className="mc-settle-list">
          {d.items.map((x) => (
            <div key={x.id} className="mc-settle-line">
              <span>
                {md(x.day)} {x.no}
              </span>
              <b>{fen(x.paid_fen - x.refunded_fen)}</b>
            </div>
          ))}
        </div>
        {d.pay_ref && <p className="mc-cp-tip">打款回单号：{d.pay_ref}</p>}
        {canConfirm && (
          <>
            <textarea
              className="mc-note"
              maxLength={200}
              placeholder="有异议写在这里（打款前平台会看），没问题留空"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="dm-two mc-sheet-acts">
              <button className="dm-btn dm-btn-l" onClick={close}>
                先不确认
              </button>
              <button className="dm-btn dm-btn-l pri" disabled={busy} onClick={confirm}>
                金额没问题，确认
              </button>
            </div>
          </>
        )}
        {!canConfirm && (
          <div className="dm-two mc-sheet-acts">
            <button className="dm-btn dm-btn-l" onClick={close}>
              知道了
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** 选门店：多门店才显示 */
function StoreSelect({
  stores,
  value,
  onChange,
}: {
  stores: StoreMoney[];
  value: number;
  onChange: (id: number) => void;
}) {
  if (stores.length <= 1) return null;
  return (
    <div className="dm-seg mc-seg-wrap">
      {stores.map((s) => (
        <button key={s.id} className={s.id === value ? 'on' : ''} onClick={() => onChange(s.id)}>
          {short(s.name)}
        </button>
      ))}
    </div>
  );
}

/** 对账：选门店，看每天的账对不对得上；有差异必须写一句才能标「已核对」 */
function ReconTab({ stores }: { stores: StoreMoney[] }) {
  const toast = useToast();
  const [storeId, setStoreId] = useState(stores[0]?.id ?? 0);
  const [rows, setRows] = useState<ReconRow[] | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState<ReconRow | null>(null);

  useEffect(() => {
    if (!storeId) return;
    setRows(null);
    getRecon(storeId).then(
      (d) => {
        setRows(d.items);
        setError('');
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, [storeId]);

  const done = (r: ReconRow) => {
    setRows((list) => list && list.map((x) => (x.id === r.id ? r : x)));
    setChecking(null);
    toast('记下了');
  };

  return (
    <>
      <StoreSelect stores={stores} value={storeId} onChange={setStoreId} />
      {error && <div className="dm-banner">没读出来：{error}</div>}
      <p className="mc-cp-tip">
        平台账 = 这天线上付过订单的实收；渠道 = 这些单在微信 / 支付宝实际到账的合计。差 1 分就算对不上，要查清楚。
      </p>
      <div className="dm-group">
        {!rows && !error && <div className="dm-empty">正在算…</div>}
        {rows && rows.length === 0 && <div className="dm-empty">这家门店还没有线上收款的日子</div>}
        {(rows ?? []).map((r) => (
          <ReconRowView key={r.id} r={r} onCheck={() => setChecking(r)} />
        ))}
      </div>
      {checking && <CheckSheet r={checking} close={() => setChecking(null)} done={done} />}
    </>
  );
}

function ReconRowView({ r, onCheck }: { r: ReconRow; onCheck: () => void }) {
  const ok = r.status === 'ok';
  return (
    <div className="dm-row mc-recon">
      <span className="dm-tile dm-c" style={tone(ok ? TONE.green : TONE.red)}>
        {ok ? <CircleCheck size={18} /> : <CircleAlert size={18} />}
      </span>
      <span className="dm-tx">
        <b>{md(r.day)}</b>
        <small>
          平台 {fen(r.orders_fen)} · 渠道 {fen(r.channel_fen)}
          {r.refund_fen > 0 && ` · 退 ${fen(r.refund_fen)}`}
        </small>
        {r.note && <small className="mc-warn">{r.note}</small>}
        {r.checked_at && <small>已核对：{r.check_note || '无差异'}</small>}
      </span>
      <span className="mc-cp-r">
        <span className={`mc-badge${ok ? '' : ' off'}`}>{r.status_name}</span>
        {!ok && !r.checked_at && (
          <button className="mc-mini" onClick={onCheck}>
            核对
          </button>
        )}
      </span>
    </div>
  );
}

function CheckSheet({ r, close, done }: { r: ReconRow; close: () => void; done: (r: ReconRow) => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const diff = r.status === 'diff';
  const submit = () => {
    setBusy(true);
    checkRecon(r.id, note)
      .then(done, (e: unknown) => toast(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button aria-label="关闭" className="dm-dim on" onClick={close} />
      <div className="dm-sheet mc-sheet">
        <div className="dm-grab-area">
          <div className="dm-grab" />
        </div>
        <h3>{md(r.day)} 对账</h3>
        <p className="mc-cp-when">
          平台 {fen(r.orders_fen)} · 渠道 {fen(r.channel_fen)}
        </p>
        {diff && (
          <p className="mc-warn">差 {fen(Math.abs(r.gap_fen))}，写一下怎么处理的（比如渠道补推了、手动补差）。</p>
        )}
        <textarea
          className="mc-note"
          maxLength={200}
          placeholder={diff ? '差在哪、怎么处理的' : '备注（选填）'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="dm-two mc-sheet-acts">
          <button className="dm-btn dm-btn-l" onClick={close}>
            先不核
          </button>
          <button className="dm-btn dm-btn-l pri" disabled={busy || (diff && !note.trim())} onClick={submit}>
            标记已核对
          </button>
        </div>
      </div>
    </>
  );
}

/** 收款：这几个数 + 每家门店的收银方式、佣金、结算周期（店长能改） */
function WalletTab({
  data,
  stores,
  owner,
  onChange,
}: {
  data: WalletData;
  stores: StoreMoney[];
  owner: boolean;
  onChange: (s: StoreMoney) => void;
}) {
  const kpis = [
    { label: '线上收款', value: fen(data.paid_fen), unit: '', sub: `${data.orders} 单` },
    { label: '退款', value: fen(data.refund_fen), unit: '', sub: '原路退回' },
    { label: '待结算', value: fen(data.unsettled_fen), unit: '', sub: '已完成未结' },
    { label: '已到账', value: fen(data.paid_out_fen), unit: '', sub: '平台已打款' },
  ];
  return (
    <>
      <div className="mc-kpis">
        {kpis.map((k) => (
          <div key={k.label} className="mc-kpi">
            <small>{k.label}</small>
            <b>
              {k.value}
              {k.unit && <em>{k.unit}</em>}
            </b>
            <i>{k.sub}</i>
          </div>
        ))}
      </div>
      {!data.online && (
        <div className="dm-banner">
          现在都是线下付（取货、送到时付），平台收不到钱，也就没有对账和结算。想让居民下单就付，把门店的收银方式改成线上付。
        </div>
      )}
      <div className="dm-sec">
        <b>门店收款设置</b>
        <span>{owner ? '点门店改' : '改要店长来'}</span>
      </div>
      <div className="dm-group">
        {stores.map((s) => (
          <StoreMoneyRow key={s.id} s={s} owner={owner} onChange={onChange} />
        ))}
      </div>
      <p className="mc-cp-tip">
        平台佣金只对线上收到的钱抽，线下付的不抽；默认 {pct(data.commission_default_bp)}，最多{' '}
        {pct(data.commission_max_bp)}，每家门店可以单独设。 改佣金只影响还没结算的，已经出的结算单不动。
      </p>
    </>
  );
}

/** 一家门店：一行摘要，点开改收银方式、佣金、结算周期 */
function StoreMoneyRow({ s, owner, onChange }: { s: StoreMoney; owner: boolean; onChange: (s: StoreMoney) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bp, setBp] = useState(String(s.commission_bp / 100));

  const save = (body: Parameters<typeof putStoreMoney>[1], done: string) => {
    setBusy(true);
    putStoreMoney(s.id, body)
      .then(
        (r) => {
          onChange(r.store);
          toast(done);
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };

  const setMode = (mode: PayMode) => {
    if (mode === s.pay_mode) return;
    save(
      { pay_mode: mode },
      mode === 'online' ? '开了线上付：居民下单就付，付了才能接单' : '改回线下付：取货、送到时付',
    );
  };

  const saveBp = () => {
    const v = Number(bp);
    if (!Number.isFinite(v) || v < 0 || v > 20) {
      toast('佣金填 0～20 之间的数，比如 3 就是 3%');
      return;
    }
    save({ commission_bp: Math.round(v * 100) }, `佣金改成 ${v}%，下张结算单按这个算`);
  };

  return (
    <>
      <button className="dm-row" onClick={() => setOpen((v) => !v)}>
        <span className="dm-tile dm-c" style={tone(s.pay_mode === 'online' ? TONE.green : TONE.gray)}>
          <WalletIcon size={18} />
        </span>
        <span className="dm-tx">
          <b>{short(s.name)}</b>
          <small>
            {s.pay_mode_name} · 佣金 {s.commission_bp_set ? pct(s.commission_bp) : '默认'} · {s.settle_cycle_name}
          </small>
        </span>
        <span className="mc-cp-r">
          <span className={`mc-badge${s.pay_mode === 'online' ? '' : ' off'}`}>
            {s.pay_mode === 'online' ? '线上付' : '线下付'}
          </span>
        </span>
      </button>
      {open && (
        <div className="mc-edit">
          <p className="mc-cp-when">{s.name}</p>
          <div className="mk-f">
            <span>收银方式</span>
          </div>
          <div className="dm-seg">
            <button
              className={s.pay_mode === 'offline' ? 'on' : ''}
              disabled={!owner || busy}
              onClick={() => setMode('offline')}
            >
              线下付
            </button>
            <button
              className={s.pay_mode === 'online' ? 'on' : ''}
              disabled={!owner || busy}
              onClick={() => setMode('online')}
            >
              线上付
            </button>
          </div>
          <p className="mc-cp-tip">
            线上付：居民下单时就付钱，付了店里才能接单；取消原路全额退。线下付：取货、送到时收钱。
          </p>
          <label className="mk-f">
            <span>平台佣金（%）</span>
            <div className="mc-comm">
              <input
                className="mk-edit"
                type="number"
                min={0}
                max={20}
                step={0.1}
                value={bp}
                disabled={!owner || busy}
                onChange={(e) => setBp(e.target.value)}
              />
              <button className="dm-btn dm-btn-l" disabled={!owner || busy} onClick={saveBp}>
                保存
              </button>
            </div>
          </label>
          {s.commission_bp_set && owner && (
            <button
              className="dm-btn dm-btn-l dm-full"
              disabled={busy}
              onClick={() => save({ clear_commission: true }, '佣金改回平台默认值')}
            >
              用平台默认佣金
            </button>
          )}
          <div className="mk-f">
            <span>结算周期</span>
          </div>
          <div className="dm-seg">
            {(['day', 'week', 'month'] as const).map((c) => (
              <button
                key={c}
                className={s.settle_cycle === c ? 'on' : ''}
                disabled={!owner || busy}
                onClick={() => save({ settle_cycle: c }, `改成${CYCLE[c]}`)}
              >
                {CYCLE[c]}
              </button>
            ))}
          </div>
          <p className="mc-cp-tip">
            按天结：每天一张结算单；按周结：周一到周日；按月结：自然月。应结不到 1 元先攒着，下期一起结；订单完成后压 1
            天再结。
          </p>
        </div>
      )}
    </>
  );
}
