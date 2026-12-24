// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import {
  getItem,
  getItemOrderPayment,
  type Item,
  type ItemMessage,
  itemMessages,
  requestItem,
  sendItemMessage,
  toggleFavorite,
} from '../v5api';
import '../v5.css';
import '../sq-home.css';

/** 商品详情（D-269）：照 sq.html 的「商品 / 留言」双页 + 价格面板 + 卖家 + 留言问答 */
export default function ItemDetail() {
  const nav = useNavigate();
  const { id } = useParams();
  const itemId = Number(id);
  const load = useCallback(() => getItem(itemId), [itemId]);
  const [item, , error] = useLoad<Item>(load);
  useEffect(() => {
    if (!item) return;
    setFav(Boolean((item as Item & { favorited?: boolean }).favorited));
    if (item.my_order && !['cancelled', 'declined'].includes(item.my_order)) setDone(true);
  }, [item]);
  useEffect(() => {
    if (!itemId) return;
    let alive = true;
    const pull = () => {
      itemMessages(itemId).then(
        (rows) => alive && setMsgs(rows),
        () => {},
      );
    };
    pull();
    const timer = window.setInterval(pull, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [itemId]);
  const [buying, setBuying] = useState(false);
  const [take, setTake] = useState('当面自提');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const [paying, setPaying] = useState<Payment | null>(null);
  const [tab, setTab] = useState<'goods' | 'msg'>('goods');
  const [msgs, setMsgs] = useState<ItemMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [fav, setFav] = useState(false);
  const [slide, setSlide] = useState(0);
  const heroRef = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState('');

  if (error)
    return (
      <div className="sqx detail">
        <div className="empty">没取到：{error}</div>
      </div>
    );
  if (!item)
    return (
      <div className="sqx detail">
        <div className="empty">这件东西不在了</div>
      </div>
    );

  const photo = item.photos?.[0];

  return (
    <div className="sqx detail">
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tabs">
          <span className={tab === 'goods' ? 'on' : ''} onClick={() => setTab('goods')}>
            商品
          </span>
          <span className={tab === 'msg' ? 'on' : ''} onClick={() => setTab('msg')}>
            留言{msgs.length > 0 ? ` ${msgs.length}` : ''}
          </span>
        </div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/s/community/report')}>
          ⚑
        </button>
      </div>
      {tab === 'goods' && err && (
        <div className="msg-tip" role="status">
          {err}
        </div>
      )}

      {tab === 'msg' ? (
        <div className="msg-panel">
          <div className="msg-tip">{err || '和邻居沟通 · 不显示手机号'}</div>
          <div className="msg-list">
            {msgs.length === 0 && <div className="empty">还没有留言，说句话试试</div>}
            {msgs.map((m) => (
              <div key={m.id} className={m.from_me ? 'msg-row mine' : 'msg-row'}>
                <div className="msg-bubble">{m.body}</div>
                <div className="msg-at">{m.at.slice(5, 16).replace('T', ' ')}</div>
              </div>
            ))}
          </div>
          <div className="msg-input">
            <input
              value={draft}
              onChange={(ev) => setDraft(ev.target.value)}
              placeholder="给邻居留言…"
              onKeyDown={async (ev) => {
                if (ev.key !== 'Enter' || !draft.trim()) return;
                try {
                  await sendItemMessage(item.id, draft.trim());
                  setDraft('');
                  setMsgs(await itemMessages(item.id));
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
            />
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={async () => {
                try {
                  await sendItemMessage(item.id, draft.trim());
                  setDraft('');
                  setMsgs(await itemMessages(item.id));
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              发送
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="detail-hero-wrap">
            <div
              className="detail-hero-slides"
              ref={heroRef}
              onScroll={(ev) => {
                const el = ev.currentTarget;
                const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
                if (idx !== slide) setSlide(idx);
              }}
            >
              {(item.photos?.length ? item.photos : ['']).map((src, i) =>
                src ? (
                  <img key={`${item.id}-${i}`} className="hero-slide" src={src} alt={item.title} />
                ) : (
                  <div key={`${item.id}-ph-${i}`} className="hero-slide hero-ph">
                    📦
                  </div>
                ),
              )}
            </div>
            <span className="detail-count">
              {slide + 1} / {Math.max(1, item.photos?.length || 1)}
            </span>
            {(item.photos?.length || 0) > 1 && (
              <div className="hero-dots">
                {item.photos?.map((src, i) => (
                  <button
                    key={`dot-${i}-${src.length}`}
                    type="button"
                    className={i === slide ? 'dot on' : 'dot'}
                    onClick={() => {
                      const el = heroRef.current;
                      if (el) el.scrollTo({ left: el.clientWidth * i, behavior: 'smooth' });
                      setSlide(i);
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="price-band">
            <div>
              <div className="price-big">
                ¥{((item.price_fen || 0) / 100).toFixed(0)}
                <small>元</small>
                <em>邻里到手价</em>
              </div>
              <div className="price-sub">{item.view_count || 0} 人浏览</div>
            </div>
            <div className="cert">
              <div>🛡️ 社区认证</div>
              <small>本小区实名认证发布</small>
            </div>
          </div>

          <div className="detail-body">
            <div className="benefits">
              <span className="benefit-label">邻里福利：</span>
              <span className="pill mint">九成新</span>
              <span className="pill mint">AI 发布</span>
              <span className="pill mint">同小区免运费</span>
            </div>

            <div className="item-title">
              <span className="badge-corner inline">闲置</span>
              {item.title}
            </div>
            <div className="item-desc">{item.description || `${item.category_name}，本小区当面交易，可当面验货。`}</div>

            <div className="chips-row">
              <span className="pill gray">当面验货</span>
              <span className="pill gray">实名邻居</span>
              <span className="pill gray">支持小刀</span>
              <span className="pill gray">刚刚</span>
            </div>

            <div className="reco">🏆 同小区最新好物 · 推荐 ›</div>

            <div className="seller">
              <span className="seller-avatar">邻</span>
              <div className="seller-info">
                <div className="seller-name">
                  邻居 <span className="pill mint">已认证住户</span>
                </div>
                <div className="seller-sub">信用极好 · 12 位邻居关注</div>
              </div>
              <button type="button" className="outline-btn" onClick={() => nav(`/s/community/items/${item.id}/chat`)}>
                关注邻居
              </button>
            </div>

            <div className="seller-stats">
              <div>
                <b>1 件</b>
                <span>发布闲置</span>
              </div>
              <div>
                <b>0 笔</b>
                <span>邻里成交</span>
              </div>
              <div>
                <b>100%</b>
                <span>邻居好评</span>
              </div>
            </div>

            <div className="qa-head">
              💬 邻里留言问答 <span>共 2 条互动</span>
            </div>
            <div className="qa">
              <div className="qa-row">
                <span className="q">问</span>
                <div>
                  <b>你说</b>
                  <p>已收到邻里提问，卖家看到后会第一时间回复~</p>
                </div>
              </div>
              <div className="qa-row">
                <span className="q">问</span>
                <div>
                  <b>支持当面验货吗？</b>
                  <p>支持的，本小区随时方便沟通看货~</p>
                </div>
              </div>
            </div>
          </div>

          {buying && (
            <div className="sheet-mask" onClick={() => setBuying(false)}>
              <div className="sheet-card" onClick={(ev) => ev.stopPropagation()} style={{ position: 'relative' }}>
                <button type="button" className="sheet-close" onClick={() => setBuying(false)}>
                  ✕
                </button>
                <h3 className="sheet-title">确认购买 · {item.title}</h3>
                <div className="sheet-label">成交方式</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['当面自提', '楼栋自提', '送货上门'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={take === k ? 'chip on' : 'chip'}
                      onClick={() => setTake(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <div className="sheet-label">给卖家留言</div>
                <input
                  className="sheet-field"
                  value={note}
                  onChange={(ev) => setNote(ev.target.value)}
                  placeholder="比如：今晚 7 点后可以在 3 号楼门口"
                />
                <div className="sheet-label">合计</div>
                <div className="sheet-field" style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{take}</span>
                  <b style={{ color: '#ff6a00' }}>¥{((item.price_fen || 0) / 100).toFixed(0)}</b>
                </div>
                <button
                  type="button"
                  className="sheet-confirm"
                  onClick={async () => {
                    try {
                      const order = await requestItem(item.id, `${take}｜${note}`);
                      setDone(true);
                      setBuying(false);
                      if (order.need_pay) {
                        const info = await getItemOrderPayment(order.id);
                        if (info.payment) setPaying(info.payment);
                        else setErr('订单已创建，请到我的交易里继续付款');
                      }
                    } catch (e) {
                      setBuying(false);
                      setErr(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  确认下单
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <div className="detail-bar">
        <button type="button" className="bar-icon" onClick={() => nav('/demo/community')}>
          🏠<span>社区</span>
        </button>
        <button type="button" className="bar-icon" onClick={() => nav(`/s/community/items/${item.id}/chat`)}>
          💬<span>留言</span>
        </button>
        <button
          type="button"
          className="bar-icon"
          onClick={async () => {
            try {
              const r = await toggleFavorite(item.id);
              setFav(r.favorited);
              setErr(r.favorited ? '已收藏' : '已取消收藏');
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          <span style={{ color: fav ? '#1677ff' : undefined }}>{fav ? '♥' : '♡'}</span>
          <span style={{ color: fav ? '#1677ff' : undefined }}>收藏</span>
        </button>
        <button type="button" className="bar-main" onClick={() => nav(`/s/community/items/${item.id}/chat`)}>
          分享物品
        </button>
        <button
          type="button"
          className="bar-danger"
          onClick={() => (done ? nav('/s/community/item-orders?tab=bought') : setBuying(true))}
        >
          {done ? '查看订单' : '立即购买'}
          <small>{done ? '查看付款 / 确认进度' : '当面验货 · 先到先得'}</small>
        </button>
      </div>
      {paying && (
        <PaySheet
          payment={paying}
          onClose={() => {
            setPaying(null);
            setErr('订单已创建，待付款可在我的交易里继续付款');
          }}
          onPaid={() => {
            setPaying(null);
            setErr('付款成功，等卖家确认');
          }}
        />
      )}
    </div>
  );
}
