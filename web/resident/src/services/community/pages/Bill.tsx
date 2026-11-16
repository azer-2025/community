import { CheckCircle2, Delete } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import { type Payment, yuan } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { type BillOrder, bill, getOrder, getShop, type Shop } from '../api';
import { ROOT } from '../Hub';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

/** 到店买单：输入金额（和收银员核对）→ 收银台付钱 → 付好了可以去评价 */
export default function Bill() {
  const id = Number(useParams().id);
  const [shop, setShop] = useState<Shop>();
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [paying, setPaying] = useState<{ order: BillOrder; pay: Payment }>();
  const [done, setDone] = useState<BillOrder>();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  useEffect(() => {
    getShop(id).then(setShop, (e: Error) => setError(e.message));
  }, [id]);

  const press = (k: string) => {
    if (k === 'del') return setAmount((a) => a.slice(0, -1));
    setAmount((a) => {
      const next = a === '0' && k !== '.' ? k : a + k;
      return /^\d{0,4}(\.\d{0,2})?$/.test(next) && next !== '.' ? next : a;
    });
  };
  const fen = Math.round(Number(amount || 0) * 100);
  const submit = async () => {
    setBusy(true);
    try {
      setPaying(await bill(id, fen));
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(false);
  };

  if (error)
    return (
      <div className="r-page">
        <NavBar title="买单" />
        <ErrorState message={error} />
      </div>
    );
  if (!shop)
    return (
      <div className="r-page cm-bill">
        <NavBar title="买单" />
        {/* 骨架：店名一行没回来，金额、提示和键盘是固定的照常显示（键盘先不能按） */}
        <Skeleton className="cm-bill-main">
          <Sk w={120} h={15} style={{ margin: '0 auto' }} />
          <div className="cm-amount empty">
            <span>¥</span>
            <b>0</b>
          </div>
          <p className="cm-tip center">和收银员核对一下金额</p>
        </Skeleton>
        <div className="cm-pad">
          {KEYS.map((k) => (
            <button key={k} disabled aria-label={k === 'del' ? '删除' : k}>
              {k === 'del' ? <Delete size={22} /> : k}
            </button>
          ))}
          <Button className="cm-pad-ok" disabled>
            付款
          </Button>
        </div>
      </div>
    );
  if (done)
    return (
      <div className="r-page cm-billdone">
        <NavBar title="买单" />
        <div className="cm-paid-ok">
          <CheckCircle2 size={56} strokeWidth={1.6} />
          <h2>付好了</h2>
          <b>¥{yuan(done.amount_fen)}</b>
          <p>{shop.name}</p>
          <Button block onClick={() => nav(`${ROOT}/review/${done.id}`, { replace: true })}>
            写评价
          </Button>
          <Button block kind="ghost" onClick={() => nav(-1)}>
            回到店铺
          </Button>
          <small>付款后 30 天内都能评价，在「我的社区 · 买单」里也能找到。</small>
        </div>
      </div>
    );
  return (
    <div className="r-page cm-bill">
      <NavBar title="买单" />
      <div className="cm-bill-main">
        <p className="cm-bill-shop">{shop.name}</p>
        <div className={`cm-amount${amount ? '' : ' empty'}`}>
          <span>¥</span>
          <b>{amount || '0'}</b>
          <i className="cm-caret" aria-hidden />
        </div>
        <p className="cm-tip center">和收银员核对一下金额</p>
        {shop.deal && <p className="cm-bill-deal">本店优惠：{shop.deal}，买单前告诉店员</p>}
      </div>
      <div className="cm-pad">
        {KEYS.map((k) => (
          <button key={k} onClick={() => press(k)} aria-label={k === 'del' ? '删除' : k}>
            {k === 'del' ? <Delete size={22} /> : k}
          </button>
        ))}
        <Button className="cm-pad-ok" disabled={fen <= 0} loading={busy} onClick={submit}>
          付款
        </Button>
      </div>
      {paying && (
        <PaySheet
          payment={paying.pay}
          onPaid={async () => {
            setDone(await getOrder(paying.order.id));
            setPaying(undefined);
          }}
          onClose={() => setPaying(undefined)}
        />
      )}
    </div>
  );
}
