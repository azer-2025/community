import { Check, MapPin, Minus, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { type Payment, yuan } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { createPrint, getMeta, getWork } from '../api';

/** 每种尺寸下面的一句说明 */
const DESC: Record<string, string> = {
  '6in': '10 × 15 厘米，放相册',
  '7in': '13 × 18 厘米，摆桌上',
  '8in-frame': '带木框，挂墙摆台都行',
  card: '对折卡片，配信封，可以写字',
};

/**
 * 冲印下单（B3-35）：选尺寸、张数 → 下单 → 收银台付款 → 冲印单页看进度。
 * 金额以服务端算的为准；印好送到小区驿站，凭取件码取。冲印是实物，下单后不退款，印坏重印。
 */
export default function Print() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const toast = useToast();
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [work, reloadWork, workError] = useLoad(() => getWork(id), [id]);
  const [size, setSize] = useState('');
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<{ order: number; pay: Payment }>();

  const error = metaError || workError;
  if (error)
    return (
      <Shell>
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadWork();
          }}
        />
      </Shell>
    );
  if (!meta || !work)
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  const sizes = meta.print_sizes.filter((s) => work.print_sizes.includes(s.key));
  if (!sizes.length)
    return (
      <Shell>
        <ErrorState message="这件作品不能冲印" />
      </Shell>
    );
  const chosen = sizes.find((s) => s.key === size) ?? sizes[0];
  const total = chosen.unit_fen * qty;

  const submit = async () => {
    setBusy(true);
    try {
      const r = await createPrint(work.id, chosen.key, qty);
      setPaying({ order: r.order.id, pay: r.pay });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const done = (order: number) => navigate(`/s/drawing/prints/${order}`, { replace: true });

  return (
    <Shell
      bar={
        <div className="dr-bar">
          <div className="dr-bar-sum">
            合计 <b className="dr-total">¥{yuan(total)}</b>
            <small>
              {chosen.name} × {qty}
            </small>
          </div>
          <Button onClick={submit} loading={busy}>
            {busy ? '正在下单' : '去支付'}
          </Button>
        </div>
      }
    >
      <div className="dr-print-work">
        {work.thumbs[0] && <img src={work.thumbs[0]} alt={`${work.kind_name} · ${work.style_name}`} />}
        <div>
          <b>{work.kind_name}</b>
          <small>{work.style_name} · 带「AI 生成」标识</small>
        </div>
      </div>
      <h2 className="dr-step">选尺寸</h2>
      <div className="dr-sizes">
        {sizes.map((s) => {
          const on = s.key === chosen.key;
          return (
            <button
              key={s.key}
              aria-pressed={on}
              className={`dr-size${on ? ' on' : ''}`}
              onClick={() => setSize(s.key)}
            >
              <span className="dr-size-txt">
                <b>{s.name}</b>
                <small>{DESC[s.key]}</small>
              </span>
              <span className="dr-size-price">¥{yuan(s.unit_fen)}</span>
              <i aria-hidden>{on && <Check size={14} strokeWidth={3} />}</i>
            </button>
          );
        })}
      </div>
      <h2 className="dr-step">张数</h2>
      <div className="r-card dr-qty">
        <span>印几张</span>
        <div className="dr-stepper">
          <button onClick={() => setQty(qty - 1)} disabled={qty <= 1} aria-label="少一张">
            <Minus size={18} />
          </button>
          <output aria-live="polite">{qty}</output>
          <button onClick={() => setQty(qty + 1)} disabled={qty >= meta.print_qty_max} aria-label="多一张">
            <Plus size={18} />
          </button>
        </div>
      </div>
      <div className="r-card dr-pickup">
        <MapPin size={20} />
        <div>
          <b>送到小区驿站自取</b>
          <small>一般第二天上午到，到了在「我的冲印」里看取件码</small>
        </div>
      </div>
      <p className="dr-tip">冲印是实物，下单后不退款；印坏了免费重印。价格是演示价，以冲印店报价为准。</p>
      {paying && <PaySheet payment={paying.pay} onPaid={() => done(paying.order)} onClose={() => done(paying.order)} />}
    </Shell>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page">
      <NavBar title="冲印" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}
