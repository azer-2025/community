import { MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { type DemoOrder, ORDER_STATUS, type OrderStatus } from './demo';
import { useHome } from './home';
import { SubPage } from './Layout';
import { useToast, yuan } from './ui';

const OPEN: OrderStatus[] = ['new', 'making', 'ready'];
const STEPS = ['下单', '接单', '备好', '完成'];
const stepOf = (s: OrderStatus) => ({ new: 0, making: 1, ready: 2, done: 3, cancelled: 3 })[s];
/** 每个状态下一步按什么 */
const NEXT: Partial<Record<OrderStatus, { label: string; to: OrderStatus; toast: string }>> = {
  new: { label: '接单', to: 'making', toast: '已接单，居民那边会看到「备货中」' },
  making: { label: '备好了', to: 'ready', toast: '已通知居民来取' },
  ready: { label: '已取走', to: 'done', toast: '这单完成了' },
};

const time = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * 接单管理：照居民端「我的工单」的样子，进行中 / 已完成两栏，最上面一单展开带进度。
 * 订单是演示数据（demo.ts），接单、备好只改这次打开里的状态，刷新就还原。
 */
export function Orders({ back }: { back: () => void }) {
  const { demo, setOrderStatus } = useHome();
  const toast = useToast();
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const all = demo?.orders ?? [];
  const items = all.filter((o) => (tab === 'open') === OPEN.includes(o.status));
  const openCount = all.filter((o) => OPEN.includes(o.status)).length;
  const act = (o: DemoOrder) => {
    const n = NEXT[o.status];
    if (!n) return;
    setOrderStatus(o.id, n.to);
    toast(n.toast);
  };
  return (
    <SubPage title="接单管理" back={back}>
      <div className="dm-seg">
        <button className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>
          进行中 {openCount || ''}
        </button>
        <button className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>
          已完成
        </button>
      </div>
      <p className="mc-note">演示数据：居民端「周边好店」下单还没上线，接单、备好只在这次打开里有效</p>
      <div className="dm-tkl">
        {!demo && <i className="sk mc-ord-sk" />}
        {demo && items.length === 0 && (
          <div className="dm-empty">{tab === 'open' ? '没有进行中的订单' : '还没有完成的订单'}</div>
        )}
        {items.map((o, i) => {
          const big = tab === 'open' && i === 0;
          const step = stepOf(o.status);
          const next = NEXT[o.status];
          return (
            <div key={o.id} className={`dm-tk${big ? ' big' : ''}`}>
              <div className="dm-tk-h">
                <span className={`dm-st ${OPEN.includes(o.status) ? 'o' : 'g'}`}>{ORDER_STATUS[o.status]}</span>
                <span className="dm-mute">
                  {o.no} · {time(o.at)}
                </span>
              </div>
              <b>{o.items.map((x) => `${x.name}×${x.qty}`).join('、')}</b>
              <small>
                {o.mode} · {o.who} · {yuan(o.amount)}
                {o.note && ` · 备注：${o.note}`}
              </small>
              {big && (
                <div className="dm-tl">
                  {STEPS.map((s, k) => (
                    <span key={s} className={`dm-tl-s${k <= step ? ' d' : ''}${k === step ? ' cur' : ''}`}>
                      {k > 0 && <i className="dm-tl-ln" />}
                      <i className="dm-tl-dot" />
                      {s}
                    </span>
                  ))}
                </div>
              )}
              {next && (
                <div className="dm-two">
                  <button className="dm-btn dm-btn-l" onClick={() => toast('演示版：联系居民还没接入')}>
                    {o.mode === '送货上门' ? <Phone size={15} /> : <MessageCircle size={15} />}
                    联系居民
                  </button>
                  <button className="dm-btn" onClick={() => act(o)}>
                    {next.label}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SubPage>
  );
}
