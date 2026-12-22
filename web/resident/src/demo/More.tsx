import { Check, Copy, Maximize2 } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useLoad } from '../components/useLoad';
import { type DemoParcel, demoApi } from './api';
import { SubPage } from './Layout';
import Sheet from './Sheet';
import { shortTime, TONE, tone, useToast } from './ui';

function Delegate({ p, reload }: { p: DemoParcel; reload: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [tail, setTail] = useState('');
  const [open, setOpen] = useState(false);
  async function submit() {
    try {
      await api('/api/parcels/' + p.id + '/proxy', { method: 'POST', json: p.proxy_name ? {} : { name, tail } });
      setOpen(false);
      reload();
      toast(p.proxy_name ? '已撤销' : '代取已登记，请将取件码告知代取人');
    } catch (e) {
      toast((e as Error).message);
    }
  }
  return (
    <div style={{ background: 'white', borderRadius: 16, padding: 14, marginBottom: 12, color: '#1753a7' }}>
      {p.aged && <p>已滞留超过 72 小时，请尽快领取</p>}
      {p.note && <p>{p.note}</p>}
      {p.proxy_name ? (
        <button onClick={submit}>
          {p.proxy_name} · 尾号 {p.proxy_tail} 代取　撤销授权
        </button>
      ) : (
        <>
          <button onClick={() => setOpen(!open)}>{open ? '取消' : '申请代取'}</button>
          {open && (
            <div style={{ display: 'grid', gap: 12, paddingTop: 12 }}>
              <input placeholder="代取人姓名" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
              <input
                placeholder="代取人手机后四位"
                maxLength={4}
                inputMode="numeric"
                value={tail}
                onChange={(e) => setTail(e.target.value)}
              />
              <button disabled={!name.trim() || tail.length !== 4} onClick={submit}>
                确认授权
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
const SKELETON_KEYS = ['a', 'b', 'c', 'd'];

function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="dm-cards" role="status" aria-label="加载中">
      {SKELETON_KEYS.slice(0, rows).map((k) => (
        <div key={k} className="dm-pc dm-pc-sk">
          <i className="sk" style={{ width: 70, height: 14 }} />
          <i className="sk" style={{ width: '62%', height: 19 }} />
          <i className="sk" style={{ width: '88%', height: 13 }} />
        </div>
      ))}
    </div>
  );
}

/* ---------------- 快递驿站 ---------------- */

/** 快递公司的品牌色（rules/parcels.py CARRIERS），没列到的灰色 */
const CARRIER_COLOR: Record<string, string> = {
  中通: '#2463d9',
  圆通: '#6a35c4',
  韵达: '#e8a400',
  申通: '#f07c00',
  极兔: '#e2231a',
  顺丰: '#1f1f1f',
  京东: '#d9261c',
  邮政: '#0a8a43',
  德邦: '#1d3f91',
};
const carrierColor = (c: string) => CARRIER_COLOR[c] ?? TONE.gray;

/** 入库时间 → 「今天到」「昨天到」「放了 3 天」（按北京时间的日历天算） */
function stayText(iso: string): string {
  const day = (d: Date) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
  const n = day(new Date()) - day(new Date(iso));
  return n <= 0 ? '今天到' : n === 1 ? '昨天到' : `放了 ${n} 天`;
}
const hm = (iso: string) => shortTime(iso).split(' ')[1];

/** 复制到剪贴板。测试服务器是 http，浏览器在非 https 页面不给 navigator.clipboard，只能走 execCommand */
function copyText(text: string): boolean {
  if (window.isSecureContext && navigator.clipboard) {
    void navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

export function Parcels({ back }: { back: () => void }) {
  const [data, reload, error] = useLoad(demoApi.parcels, [], true);
  const [show, setShow] = useState<DemoParcel | null>(null);
  const waiting = (data?.items ?? []).filter((p) => p.status === 'waiting');
  const picked = (data?.items ?? []).filter((p) => p.status !== 'waiting');
  const oldest = waiting.at(-1);
  return (
    <SubPage
      title="快递驿站"
      back={back}
      gray
      overlay={show && waiting.some((p) => p.id === show.id) && <ShowCode p={show} onClose={() => setShow(null)} />}
    >
      {error && <div className="dm-banner">没读到快递：{error}</div>}
      <div className={`dm-pk-hero${data && waiting.length === 0 ? ' done' : ''}`}>
        <div className="dm-pk-hero-t">
          <small>{data && waiting.length === 0 ? '暂无待取' : '等你去取'}</small>
          <div className="dm-pk-n">
            {data ? (
              <b key={waiting.length}>{waiting.length}</b>
            ) : (
              <i className="sk" style={{ width: 40, height: 48 }} />
            )}
            <span>件</span>
          </div>
          <p>
            {!data
              ? ' '
              : oldest
                ? `最早一件${stayText(oldest.in_at).replace('放了', '已放')}，到驿站报取件码就能取`
                : '新快递入库会出现在这里'}
          </p>
        </div>
        <ParcelArt count={waiting.length} />
      </div>

      {!data && !error && <ListSkeleton rows={2} />}
      {waiting.length > 0 && (
        <div className="dm-lf-bar">
          <b>取件码</b>
          <span className="dm-pk-hint">点码可以复制</span>
        </div>
      )}
      <div className="dm-pk-list">
        {waiting.map((p, i) => (
          <div key={p.id}>
            <Ticket p={p} i={i} onShow={() => setShow(p)} />
            <Delegate p={p} reload={reload} />
          </div>
        ))}
      </div>

      {picked.length > 0 && (
        <>
          <div className="dm-lf-bar">
            <b>异常及出库记录</b>
            <span className="dm-pk-hint">近 7 天</span>
          </div>
          <div className="dm-pk-done">
            {picked.map((p) => (
              <div key={p.id} className="dm-pk-d">
                <span className="dm-pk-logo sm" style={tone(carrierColor(p.carrier))}>
                  {p.carrier.slice(0, 1)}
                </span>
                <span className="dm-lf-t">
                  <b>
                    {p.carrier} · 尾号 {p.tracking_tail}
                  </b>
                  <small>
                    {shortTime(p.out_at || p.in_at)} {p.note}
                  </small>
                </span>
                <span className="dm-pk-ok">
                  <Check size={14} strokeWidth={3} />
                  {p.status_name}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </SubPage>
  );
}

/** 一件待取：像一张取件小票，上半是快递信息和进度，虚线撕口下面是大号取件码 */
function Ticket({ p, i, onShow }: { p: DemoParcel; i: number; onShow: () => void }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  const copy = () => {
    if (!copyText(p.pickup_code)) {
      toast('这个浏览器不让复制，长按取件码手动复制');
      return;
    }
    navigator.vibrate?.(12);
    setCopied(true);
  };
  return (
    <div className="dm-tkt dm-rise" style={{ ...tone(carrierColor(p.carrier)), '--i': i } as CSSProperties}>
      <div className="dm-tkt-top">
        <span className="dm-pk-logo">{p.carrier.slice(0, 1)}</span>
        <span className="dm-lf-t">
          <b>{p.carrier}快递</b>
          <small>运单尾号 {p.tracking_tail}</small>
        </span>
        <em className="dm-tkt-age">{stayText(p.in_at)}</em>
      </div>
      <ol className="dm-tkt-track">
        <li className="on">
          <i />
          到驿站<small>{hm(p.in_at)}</small>
        </li>
        <li className="now">
          <i />
          等你取<small>现在</small>
        </li>
        <li>
          <i />
          取走<small>报码取件</small>
        </li>
      </ol>
      <div className="dm-tkt-cut" />
      <div className="dm-tkt-b">
        <button
          className={`dm-tkt-code${copied ? ' copied' : ''}`}
          onClick={copy}
          aria-label={`复制取件码 ${p.pickup_code}`}
        >
          <small>取件码</small>
          <b>{p.pickup_code}</b>
          <span className="dm-tkt-cp">
            {copied ? <Check size={15} strokeWidth={2.6} /> : <Copy size={15} />}
            {copied ? '已复制' : '复制'}
          </span>
        </button>
        <button className="dm-tkt-show" onClick={onShow} aria-label="出示取件码">
          <Maximize2 size={20} />
        </button>
      </div>
    </div>
  );
}

/** 出示取件码：放大到整屏宽，到驿站举给店员看 */
function ShowCode({ p, onClose }: { p: DemoParcel; onClose: () => void }) {
  return (
    <Sheet title="出示取件码" onClose={onClose} fit>
      <div className="dm-show" style={tone(carrierColor(p.carrier))}>
        <span className="dm-pk-logo lg">{p.carrier.slice(0, 1)}</span>
        <small>
          {p.carrier}快递 · 运单尾号 {p.tracking_tail}
        </small>
        <div className="dm-show-code">
          {[...p.pickup_code].map((ch, k) => (
            // 取件码按位拆开逐个弹出；同一个码里字符会重复，只能用位置当 key
            // biome-ignore lint/suspicious/noArrayIndexKey: 取件码的字符按位置排，没有别的稳定 key
            <span key={k} style={{ '--k': k } as CSSProperties}>
              {ch}
            </span>
          ))}
        </div>
        <p>把屏幕给驿站店员看，或者报这个码</p>
      </div>
    </Sheet>
  );
}

/** 头图：手绘的一摞牛皮纸快递箱，件数多就多叠一个 */
function ParcelArt({ count }: { count: number }) {
  return (
    <svg className="dm-pk-art" viewBox="0 0 132 120" aria-hidden="true">
      <defs>
        <linearGradient id="pkTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6d9a8" />
          <stop offset="1" stopColor="#e9bd7c" />
        </linearGradient>
        <linearGradient id="pkL" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9a35c" />
          <stop offset="1" stopColor="#c98b42" />
        </linearGradient>
        <linearGradient id="pkR" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c48443" />
          <stop offset="1" stopColor="#ad6f31" />
        </linearGradient>
      </defs>
      <ellipse cx="66" cy="110" rx="50" ry="7" fill="rgba(30,60,140,.12)" />
      {/* 下面的大箱子 */}
      <g className="dm-pk-box b1">
        <path d="M18 58 L66 80 L66 112 L18 90 Z" fill="url(#pkL)" />
        <path d="M66 80 L114 58 L114 90 L66 112 Z" fill="url(#pkR)" />
        <path d="M18 58 L66 36 L114 58 L66 80 Z" fill="url(#pkTop)" />
        <path d="M42 47 L90 69 L90 76 L42 54 Z" fill="#fff" opacity=".55" />
        <path d="M78 74 L104 62 L104 70 L78 82 Z" fill="#fff" opacity=".9" />
        <path d="M82 75 L100 67 M82 78 L94 72.5" stroke="#c4cad6" strokeWidth="1.2" />
      </g>
      {/* 上面叠的小箱子：两件以上才有 */}
      {count > 1 && (
        <g className="dm-pk-box b2">
          <path d="M40 30 L66 42 L66 60 L40 48 Z" fill="url(#pkL)" />
          <path d="M66 42 L92 30 L92 48 L66 60 Z" fill="url(#pkR)" />
          <path d="M40 30 L66 18 L92 30 L66 42 Z" fill="url(#pkTop)" />
          <path d="M53 24 L79 36 L79 40 L53 28 Z" fill="#fff" opacity=".55" />
        </g>
      )}
      {/* 右上角的蓝色提醒点 */}
      {count > 0 && (
        <g className="dm-pk-ping">
          <circle cx="112" cy="22" r="13" fill="#0a84ff" />
          <text x="112" y="27" textAnchor="middle" fontSize="14" fontWeight="700" fill="#fff">
            {count}
          </text>
        </g>
      )}
    </svg>
  );
}
