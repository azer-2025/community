import { Download, ImagePlus, X } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { useEffect, useRef, useState } from 'react';
import { shrinkPhoto } from '../api/community';
import type { Store } from '../api/merchant';
import { type Coupon, getCoupons } from '../api/shop';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { useToast } from './ui';
import './biz.css';

/** 海报 1080×1440（3:4），朋友圈、店门口打印都合适 */
const W = 1080;
const H = 1440;
const BRAND = '#3370ff';
const INK = '#1d1d1f';
const GRAY = '#6e6e73';
const FONT = '"PingFang SC","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif';
const TITLE_MAX = 14;
const SUB_MAX = 40;
const DEAL_MAX = 12;

type Kind = 'new' | 'deal' | 'sign';
const KINDS: [Kind, string, string][] = [
  ['new', '新品到店', '上面放照片，下面写到了什么'],
  ['deal', '优惠活动', '顶上一条大字写优惠，适合配券'],
  ['sign', '店铺招牌', '店名、营业时间、地址，贴门口'],
];

/** 周边好店里这家店的店铺页：居民扫码直接进店下单、领券 */
const storeUrl = (id: number) => `${window.location.origin}/r/s/shops/store/${id}`;

/** 一段字按宽度折行，最多 lines 行，超出的最后一行加「…」 */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of text) {
    if (ch === '\n' || ctx.measureText(line + ch).width > width) {
      out.push(line);
      line = ch === '\n' ? '' : ch;
      if (out.length === lines) break;
    } else line += ch;
  }
  if (out.length < lines && line) out.push(line);
  if (out.length === lines && out.join('').length < text.replace(/\n/g, '').length) {
    let last = out[lines - 1];
    while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    out[lines - 1] = `${last}…`;
  }
  return out;
}

function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  o: {
    size: number;
    weight?: number;
    color?: string;
    width: number;
    lines?: number;
    gap?: number;
    align?: CanvasTextAlign;
  },
): number {
  ctx.font = `${o.weight ?? 400} ${o.size}px ${FONT}`;
  ctx.fillStyle = o.color ?? INK;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'top';
  const rows = wrap(ctx, s, o.width, o.lines ?? 1);
  const step = o.size * (o.gap ?? 1.3);
  rows.forEach((r, i) => {
    ctx.fillText(r, x, y + i * step);
  });
  return y + rows.length * step;
}

/** 一行放得下的最大字号（从 max 往下调，最小 min）；店名这种不该折行的字用 */
function fit(
  ctx: CanvasRenderingContext2D,
  s: string,
  width: number,
  max: number,
  min: number,
  weight: number,
): number {
  let size = max;
  for (; size > min; size -= 4) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (ctx.measureText(s).width <= width) break;
  }
  return size;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

/** 二维码画在白底方块里，下面一行小字 */
function qr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number, label: string) {
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  const n = q.getModuleCount();
  roundRect(ctx, x, y, size, size, 24, '#fff');
  const pad = 22;
  const cell = (size - pad * 2) / n;
  ctx.fillStyle = INK;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (q.isDark(r, c)) ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
  text(ctx, label, x + size / 2, y + size + 14, { size: 26, color: GRAY, width: size + 80, align: 'center' });
}

/** 照片铺满一块（裁中间） */
function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / s;
  const sh = h / s;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

interface Spec {
  kind: Kind;
  store: Store;
  title: string;
  sub: string;
  deal: string;
  photo: HTMLImageElement | null;
  withQr: boolean;
}

function draw(ctx: CanvasRenderingContext2D, p: Spec) {
  const short = p.store.name;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  const url = storeUrl(p.store.id);
  const qrSize = 260;
  if (p.kind === 'new') {
    const ph = 820;
    if (p.photo) cover(ctx, p.photo, 0, 0, W, ph);
    else roundRect(ctx, 0, 0, W, ph, 0, '#f2f4f8');
    if (!p.photo)
      text(ctx, '在右边加一张照片', W / 2, ph / 2 - 30, { size: 44, color: GRAY, width: W, align: 'center' });
    roundRect(ctx, 72, ph - 46, 220, 92, 46, BRAND);
    text(ctx, '新品到店', 182, ph - 22, { size: 40, weight: 700, color: '#fff', width: 220, align: 'center' });
    let y = text(ctx, p.title || '写个标题', 72, ph + 90, {
      size: 76,
      weight: 800,
      width: W - 144,
      lines: 2,
      gap: 1.2,
    });
    y = text(ctx, p.sub, 72, y + 18, {
      size: 38,
      color: GRAY,
      width: p.withQr ? W - 144 - qrSize - 40 : W - 144,
      lines: 3,
      gap: 1.45,
    });
    text(ctx, short, 72, H - 120, { size: 36, weight: 600, width: W - 144 - (p.withQr ? qrSize : 0) });
    if (p.withQr) qr(ctx, url, W - 72 - qrSize, H - 72 - qrSize - 50, qrSize, '扫码进店下单');
  } else if (p.kind === 'deal') {
    roundRect(ctx, 0, 0, W, 520, 0, BRAND);
    text(ctx, short, 72, 72, { size: 38, weight: 600, color: 'rgba(255,255,255,0.9)', width: W - 144 });
    text(ctx, p.deal || '写优惠', W / 2, 190, {
      size: 150,
      weight: 900,
      color: '#fff',
      width: W - 120,
      align: 'center',
    });
    text(ctx, '周边好店领券，下单自动减', W / 2, 400, {
      size: 38,
      color: 'rgba(255,255,255,0.9)',
      width: W,
      align: 'center',
    });
    let top = 600;
    if (p.photo) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(72, 580, W - 144, 420, 32);
      ctx.clip();
      cover(ctx, p.photo, 72, 580, W - 144, 420);
      ctx.restore();
      top = 1050;
    }
    let y = text(ctx, p.title || '写个标题', 72, top, { size: 68, weight: 800, width: W - 144, lines: 2, gap: 1.2 });
    y = text(ctx, p.sub, 72, y + 16, {
      size: 36,
      color: GRAY,
      width: p.withQr ? W - 144 - qrSize - 40 : W - 144,
      lines: 3,
      gap: 1.45,
    });
    if (p.withQr) qr(ctx, url, W - 72 - qrSize, H - 72 - qrSize - 50, qrSize, '扫码领券');
  } else {
    roundRect(ctx, 0, 0, W, 24, 0, BRAND);
    const size = fit(ctx, short, W - 120, 104, 64, 900);
    text(ctx, short, W / 2, 250 - size / 2, {
      size,
      weight: 900,
      width: W - 120,
      align: 'center',
      lines: 2,
      gap: 1.15,
    });
    text(ctx, p.title, W / 2, 460, { size: 50, weight: 600, color: BRAND, width: W - 160, align: 'center' });
    let y = text(ctx, p.sub, W / 2, 550, {
      size: 36,
      color: GRAY,
      width: W - 200,
      align: 'center',
      lines: 2,
      gap: 1.45,
    });
    if (p.store.hours)
      y = text(ctx, `营业时间 ${p.store.hours}`, W / 2, y + 30, { size: 34, width: W, align: 'center' });
    text(ctx, p.store.address, W / 2, y + 16, { size: 32, color: GRAY, width: W - 200, align: 'center' });
    if (p.withQr) qr(ctx, url, (W - 340) / 2, 860, 340, '扫码进店：下单、领券、预约');
  }
}

/**
 * 海报设计（D-223）：选门店和样式，填标题、说明（优惠活动可以直接选在发的券），加一张照片，带上周边好店店铺页的二维码，
 * 在手机上画好，保存成图片发朋友圈或打印贴门口。不经过中台、不存，换样式、改字随时重画。
 */
export function Poster({ back }: { back: () => void }) {
  const { me } = useHome();
  const toast = useToast();
  const stores = me.merchant.store_list;
  const [storeId, setStoreId] = useState<number>(stores[0]?.id);
  const [kind, setKind] = useState<Kind>('new');
  const [title, setTitle] = useState('');
  const [sub, setSub] = useState('');
  const [deal, setDeal] = useState('');
  const [withQr, setWithQr] = useState(true);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [url, setUrl] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const store = stores.find((s) => s.id === storeId) ?? stores[0];
  useEffect(() => {
    getCoupons().then(
      (d) => setCoupons(d.items.filter((c) => c.state === 'active')),
      () => setCoupons([]),
    );
  }, []);
  const usable = coupons.filter((c) => c.store_id === null || c.store_id === storeId);

  useEffect(() => {
    if (!store) return;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let alive = true;
    document.fonts.ready.then(() => {
      if (!alive) return;
      draw(ctx, { kind, store, title, sub, deal, photo, withQr });
      setUrl(canvas.toDataURL('image/png'));
    });
    return () => {
      alive = false;
    };
  }, [kind, store, title, sub, deal, photo, withQr]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      const blob = await shrinkPhoto(f, 1600);
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      setPhoto(img);
    } catch (e) {
      toast((e as Error).message);
    }
    if (file.current) file.current.value = '';
  };
  const save = async () => {
    const href = URL.createObjectURL(await (await fetch(url)).blob());
    const a = document.createElement('a');
    a.href = href;
    a.download = `poster-${store?.id ?? 0}-${kind}.png`; // 文件名用英文：有的浏览器认不了中文文件名，会存成 download
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    toast('已保存；手机上也可以长按图片保存');
  };

  return (
    <SubPage title="海报设计" back={back}>
      <p className="mc-cp-tip">选样式、写几句话、加张照片，海报上带店铺页的二维码，居民扫了直接进店下单、领券。</p>
      <div className="mc-pt-preview">{url ? <img src={url} alt="海报预览" /> : <i className="sk" />}</div>
      <button className="dm-btn dm-full mc-pt-save" disabled={!url} onClick={save}>
        <Download size={17} />
        保存图片
      </button>
      <div className="dm-group mk-form mc-pt-form">
        {stores.length > 1 && (
          <div className="mk-f">
            <span>哪家门店</span>
            <StorePicker stores={stores} value={storeId} all={false} onChange={(id) => id && setStoreId(id)} />
          </div>
        )}
        <div className="mk-f">
          <span>样式</span>
          <div className="mc-pt-kinds">
            {KINDS.map(([k, name, desc]) => (
              <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                <b>{name}</b>
                <small>{desc}</small>
              </button>
            ))}
          </div>
        </div>
        {kind === 'deal' && (
          <div className="mk-f">
            <span>优惠（大字）</span>
            {usable.length > 0 && (
              <div className="dm-chips mc-pt-chips">
                {usable.map((c) => (
                  <button
                    key={c.id}
                    className={`dm-chip${deal === c.rule ? ' on' : ''}`}
                    onClick={() => setDeal(c.rule)}
                  >
                    {c.rule}
                  </button>
                ))}
              </div>
            )}
            <input
              className="mk-edit"
              value={deal}
              maxLength={DEAL_MAX}
              placeholder={usable.length ? '选上面在发的券，或者自己写' : '比如「满 30 减 5」「第二份半价」'}
              onChange={(e) => setDeal(e.target.value)}
            />
          </div>
        )}
        <label className="mk-f">
          <span>{kind === 'sign' ? '一句话招牌' : '标题'}</span>
          <input
            className="mk-edit"
            value={title}
            maxLength={TITLE_MAX}
            placeholder={kind === 'sign' ? '比如「三十年老店，现做现卖」' : '比如「洪山菜薹到货了」'}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="mk-f">
          <span>说明</span>
          <textarea
            className="mk-edit"
            rows={2}
            value={sub}
            maxLength={SUB_MAX}
            placeholder="几点、在哪个门店、怎么买"
            onChange={(e) => setSub(e.target.value)}
          />
        </label>
        {kind !== 'sign' && (
          <div className="mk-f">
            <span>照片</span>
            <div className="mc-pt-photo">
              {photo ? (
                <>
                  <img src={photo.src} alt="海报照片" />
                  <button aria-label="去掉照片" onClick={() => setPhoto(null)}>
                    <X size={14} strokeWidth={2.6} />
                  </button>
                </>
              ) : (
                <button className="add" onClick={() => file.current?.click()}>
                  <ImagePlus size={22} strokeWidth={1.6} />
                  加一张
                </button>
              )}
              <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
            </div>
          </div>
        )}
        <div className="mk-f mc-pt-qr">
          <span>店铺页二维码</span>
          <div className="dm-chips">
            {[true, false].map((v) => (
              <button key={String(v)} className={`dm-chip${withQr === v ? ' on' : ''}`} onClick={() => setWithQr(v)}>
                {v ? '带上' : '不要'}
              </button>
            ))}
          </div>
        </div>
      </div>
    </SubPage>
  );
}
