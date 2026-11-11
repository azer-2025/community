import {
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  LogOut,
  MapPin,
  Receipt,
  Star,
  Wrench,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import {
  type Act,
  hm,
  type Me,
  money,
  type Notice,
  type PartnerError,
  type POrder,
  papi,
  partnerToken,
  type Statement,
  type Tab,
} from './api';
import './partner.css';

const POLL_MS = 8000;
const ACT_TEXT: Record<Act, string> = { accept: '接单', reject: '拒单', arrive: '已到达，开始服务', finish: '完工' };

/** 隔几秒重读一次（页面在前台时），新订单、居民取消都能及时看到 */
function useData<T>(load: () => Promise<T>, deps: unknown[] = [], poll = false) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const loader = useRef(load);
  loader.current = load;
  const key = JSON.stringify(deps); // deps 变了（换了一栏、换了单号）才换一个 run，重新加载
  // biome-ignore lint/correctness/useExhaustiveDependencies: key 就是 deps，变了要重新加载
  const run = useCallback(() => {
    loader.current().then(
      (d) => {
        setData(d);
        setError('');
      },
      (e: PartnerError) => setError(e.message),
    );
  }, [key]);
  useEffect(run, [run]);
  useEffect(() => {
    if (!poll) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && run(), POLL_MS);
    return () => window.clearInterval(t);
  }, [poll, run]);
  return { data, error, reload: run, setData };
}

/**
 * 服务商端（B3-43、B4-31、B4-37，D-216）：服务商负责人用手机号 + 验证码登录，接单、上门、完工，看新订单通知、
 * 看每单分润和月度分润单。由运营端托管在 /p/（和运营后台同一个端口），手机打开。
 */
export default function PartnerApp() {
  const [authed, setAuthed] = useState(!!partnerToken.get());
  if (!authed) return <Login done={() => setAuthed(true)} />;
  return (
    <div className="pt">
      <Routes>
        <Route index element={<Orders onLogout={() => setAuthed(false)} />} />
        <Route path="orders/:no" element={<OrderPage />} />
        <Route path="notices" element={<Notices />} />
        <Route path="statement" element={<StatementPage />} />
        <Route path="*" element={<Navigate to="/p/" replace />} />
      </Routes>
    </div>
  );
}

function Login({ done }: { done: () => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = () => {
    setBusy(true);
    setError('');
    papi<{ demo_code: string | null; minutes: number }>('/code', { phone }).then(
      (r) => {
        setBusy(false);
        setHint(
          r.demo_code
            ? `演示环境短信不真发，验证码是 ${r.demo_code}（${r.minutes} 分钟内有效）`
            : `验证码已发到 ${phone}，${r.minutes} 分钟内有效`,
        );
        if (r.demo_code) setCode(r.demo_code);
      },
      (e: PartnerError) => {
        setBusy(false);
        setError(e.message);
      },
    );
  };
  const login = () => {
    setBusy(true);
    setError('');
    papi<{ token: string }>('/login', { phone, code }).then(
      (r) => {
        partnerToken.set(r.token);
        done();
      },
      (e: PartnerError) => {
        setBusy(false);
        setError(e.message);
      },
    );
  };
  return (
    <div className="pt pt-login">
      <div className="pt-brand">
        <span className="pt-logo">
          <Wrench size={26} />
        </span>
        <h1>汉阳澍 · 服务商端</h1>
        <p>接单、上门、完工、对账，都在这里</p>
      </div>
      <label className="pt-field">
        <span>负责人手机号</span>
        <input
          inputMode="numeric"
          maxLength={11}
          placeholder="入驻时登记的手机号"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
        />
      </label>
      <label className="pt-field">
        <span>验证码</span>
        <div className="pt-code">
          <input
            inputMode="numeric"
            maxLength={6}
            placeholder="6 位数字"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <button type="button" disabled={phone.length !== 11 || busy} onClick={send}>
            获取验证码
          </button>
        </div>
      </label>
      {hint && <p className="pt-hint">{hint}</p>}
      {error && <p className="pt-err">{error}</p>}
      <button
        type="button"
        className="pt-btn"
        disabled={phone.length !== 11 || code.length !== 6 || busy}
        onClick={login}
      >
        登录
      </button>
    </div>
  );
}

function Shell({
  title,
  back,
  right,
  children,
}: {
  title: string;
  back?: boolean;
  right?: ReactNode;
  children: ReactNode;
}) {
  const nav = useNavigate();
  return (
    <>
      <header className="pt-top">
        {back ? (
          <button type="button" className="pt-back" aria-label="返回" onClick={() => nav(-1)}>
            <ChevronLeft size={24} />
          </button>
        ) : (
          <span />
        )}
        <h1>{title}</h1>
        <span className="pt-top-r">{right}</span>
      </header>
      <main className="pt-main">{children}</main>
      {!back && <BottomNav />}
    </>
  );
}

function BottomNav() {
  return (
    <nav className="pt-tabbar">
      <NavLink to="/p/" end>
        <ClipboardList size={22} />
        订单
      </NavLink>
      <NavLink to="/p/notices">
        <Bell size={22} />
        通知
      </NavLink>
      <NavLink to="/p/statement">
        <Receipt size={22} />
        对账
      </NavLink>
    </nav>
  );
}

function Orders({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('new');
  const me = useData(() => papi<Me>('/me'), [], true);
  const list = useData(() => papi<{ items: POrder[] }>(`/orders?tab=${tab}`), [tab], true);
  const error = me.error || list.error;
  const logout = () => {
    partnerToken.clear();
    onLogout();
  };
  return (
    <Shell
      title={me.data?.short ?? '服务商端'}
      right={
        <button type="button" className="pt-icon" aria-label="退出登录" onClick={logout}>
          <LogOut size={20} />
        </button>
      }
    >
      {me.data && (
        <div className="pt-hero">
          <div>
            <b>{me.data.category}</b>
            <small>
              {me.data.stage} · 在手 {me.data.load}/{me.data.capacity} 单
            </small>
          </div>
          <span className="pt-score">
            <Star size={16} fill="currentColor" strokeWidth={0} />
            {me.data.rating.toFixed(1)}
          </span>
          {me.data.block && <p className="pt-block">现在不能接新单：{me.data.block}</p>}
          {me.data.unread > 0 && (
            <Link to="/p/notices" className="pt-unread">
              <Bell size={16} />
              {me.data.unread} 条新通知
              <ChevronRight size={16} />
            </Link>
          )}
        </div>
      )}
      <div className="pt-tabs">
        {(['new', 'doing', 'done'] as Tab[]).map((t) => (
          <button type="button" key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>
            {me.data?.tabs[t] ?? t}
            {!!me.data?.counts[t] && <em>{me.data.counts[t]}</em>}
          </button>
        ))}
      </div>
      {error && <p className="pt-err">{error}</p>}
      {list.data?.items.length === 0 && (
        <p className="pt-empty">{tab === 'new' ? '暂时没有待接的单，新订单会推送通知' : '这里还没有订单'}</p>
      )}
      <div className="pt-list" key={tab}>
        {list.data?.items.map((o, i) => (
          <OrderCard key={o.no} o={o} i={i} />
        ))}
      </div>
    </Shell>
  );
}

function OrderCard({ o, i }: { o: POrder; i: number }) {
  return (
    <Link to={`/p/orders/${o.no}`} className="pt-card pt-rise" style={{ '--i': Math.min(i, 8) } as CSSProperties}>
      <div className="pt-card-h">
        <b>{o.service}</b>
        <span className={`pt-st ${o.status}`}>{o.status_text}</span>
      </div>
      <p>
        <CalendarClock size={15} />
        {hm(o.appointment_at)} 上门 · 约 {o.minutes} 分钟
        {o.overdue && <em className="pt-late">超时</em>}
      </p>
      <p>
        <MapPin size={15} />
        {o.community} {o.address} · {o.resident}
      </p>
      <div className="pt-card-f">
        <span>{money(o.amount)}</span>
        {o.from_app && <i>居民端下单</i>}
        {o.urges > 0 && <i className="warn">居民催了 {o.urges} 次</i>}
      </div>
    </Link>
  );
}

function OrderPage() {
  const { no = '' } = useParams();
  const { data: o, error, setData } = useData(() => papi<POrder>(`/orders/${no}`), [no], true);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [msg, setMsg] = useState('');
  const nav = useNavigate();
  const run = (a: Act) => {
    setBusy(true);
    setMsg('');
    papi<POrder>(`/orders/${no}/${a}`, { reason }).then(
      (n) => {
        setBusy(false);
        if (n.status === 'rejected') {
          nav('/p/', { replace: true });
          return;
        }
        setData(n);
        setMsg(`${ACT_TEXT[a]}成功`);
        navigator.vibrate?.(12);
      },
      (e: PartnerError) => {
        setBusy(false);
        setMsg(e.message);
      },
    );
  };
  const steps: [string, string | null][] = o
    ? [
        ['派单', o.dispatched_at],
        ['接单', o.accepted_at],
        ['上门', o.arrived_at],
        ['完工', o.finished_at],
      ]
    : [];
  return (
    <Shell title="订单详情" back>
      {error && <p className="pt-err">{error}</p>}
      {o && (
        <>
          <div className="pt-card pt-detail">
            <div className="pt-card-h">
              <b>{o.service}</b>
              <span className={`pt-st ${o.status}`}>{o.status_text}</span>
            </div>
            <dl>
              <dt>上门</dt>
              <dd>
                {hm(o.appointment_at)}（约 {o.minutes} 分钟）
              </dd>
              <dt>地址</dt>
              <dd>
                {o.community} {o.address}
              </dd>
              <dt>居民</dt>
              <dd>{o.resident}（联系居民请走平台客服）</dd>
              <dt>金额</dt>
              <dd>{money(o.amount)}（平台统一价，按签约比例分润）</dd>
              <dt>单号</dt>
              <dd className="pt-mono">{o.no}</dd>
              {o.cancel_reason && (
                <>
                  <dt>取消</dt>
                  <dd>{o.cancel_reason}</dd>
                </>
              )}
              {o.rating && (
                <>
                  <dt>评价</dt>
                  <dd>
                    {o.rating} 星 {o.comment}
                  </dd>
                </>
              )}
            </dl>
          </div>
          <ol className="pt-steps">
            {steps.map(([t, at]) => (
              <li key={t} className={at ? 'on' : ''}>
                <CheckCircle2 size={18} />
                <b>{t}</b>
                <small>{hm(at)}</small>
              </li>
            ))}
          </ol>
          {msg && <p className="pt-hint">{msg}</p>}
          {rejecting ? (
            <div className="pt-card">
              <b>为什么不接？</b>
              <div className="pt-reasons">
                {['人手不够', '时间排不开', '超出服务范围'].map((r) => (
                  <button type="button" key={r} className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>
                    {r}
                  </button>
                ))}
              </div>
              <div className="pt-two">
                <button type="button" className="pt-btn ghost" onClick={() => setRejecting(false)}>
                  再想想
                </button>
                <button
                  type="button"
                  className="pt-btn danger"
                  disabled={!reason || busy}
                  onClick={() => run('reject')}
                >
                  确认拒单
                </button>
              </div>
            </div>
          ) : (
            o.actions.length > 0 && (
              <div className="pt-foot">
                {o.actions.includes('reject') && (
                  <button type="button" className="pt-btn ghost" onClick={() => setRejecting(true)}>
                    拒单
                  </button>
                )}
                {o.actions
                  .filter((a) => a !== 'reject')
                  .map((a) => (
                    <button type="button" key={a} className="pt-btn" disabled={busy} onClick={() => run(a)}>
                      {ACT_TEXT[a]}
                    </button>
                  ))}
              </div>
            )
          )}
        </>
      )}
    </Shell>
  );
}

function Notices() {
  const { data, error, reload } = useData(() => papi<{ unread: number; items: Notice[] }>('/notices'), [], true);
  const readAll = () => papi('/notices/read', {}).then(reload);
  return (
    <Shell
      title="通知"
      right={
        data && data.unread > 0 ? (
          <button type="button" className="pt-link" onClick={readAll}>
            全部已读
          </button>
        ) : null
      }
    >
      {error && <p className="pt-err">{error}</p>}
      {data?.items.length === 0 && <p className="pt-empty">还没有通知</p>}
      <div className="pt-list">
        {data?.items.map((n, i) => (
          <Link
            key={n.id}
            to={n.order_no ? `/p/orders/${n.order_no}` : '/p/notices'}
            className={`pt-card pt-notice pt-rise${n.read ? '' : ' unread'}`}
            style={{ '--i': Math.min(i, 8) } as CSSProperties}
          >
            <div className="pt-card-h">
              <b>{n.title}</b>
              <small>{hm(n.at)}</small>
            </div>
            <p>{n.body}</p>
            <small className="pt-sms">
              {n.sms === 'logged' ? '同时记了一条短信（测试环境只记录不发）' : '没留手机号，只有站内通知'}
            </small>
          </Link>
        ))}
      </div>
    </Shell>
  );
}

function StatementPage() {
  const [period, setPeriod] = useState('');
  const { data, error } = useData(() => papi<Statement>(`/statement?period=${period}`), [period]);
  return (
    <Shell title="结算对账">
      {error && <p className="pt-err">{error}</p>}
      {data && (
        <>
          <div className="pt-periods">
            {data.periods.map((p) => (
              <button type="button" key={p} className={p === data.period ? 'on' : ''} onClick={() => setPeriod(p)}>
                {p}
              </button>
            ))}
          </div>
          <div className="pt-hero pt-sum">
            <div>
              <small>{data.period} 应得（按单记录）</small>
              <b className="pt-big">{money(data.total.provider_amount)}</b>
              <small>
                {data.count} 单 · 流水 {money(data.total.gross)}
              </small>
            </div>
          </div>
          {data.bill ? (
            <div className="pt-card">
              <div className="pt-card-h">
                <b>月度分润单 {data.bill.no}</b>
                <span className="pt-st">{data.bill.status_text}</span>
              </div>
              {data.bill.lines.map((l) => (
                <p key={`${l.kind}${l.note}`} className="pt-line">
                  <span>
                    {l.kind}
                    <small>{l.note}</small>
                  </span>
                  <b className={l.amount < 0 ? 'neg' : ''}>{money(l.amount)}</b>
                </p>
              ))}
              <p className="pt-line total">
                <span>合计</span>
                <b>{money(data.bill.amount)}</b>
              </p>
            </div>
          ) : (
            <p className="pt-empty">这个月的分润单月底后出，下面是每单的分润记录（只记录，不结算）</p>
          )}
          <div className="pt-list">
            {data.items.map((s) => (
              <Link key={s.order_no + s.kind} to={`/p/orders/${s.order_no}`} className="pt-card pt-split">
                <span>
                  <b>{s.service}</b>
                  <small>
                    {hm(s.at)} · {s.kind_text} · 流水 {money(s.gross)} × {Math.round(s.rate * 100)}%
                  </small>
                </span>
                <b>{money(s.provider_amount)}</b>
              </Link>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}
