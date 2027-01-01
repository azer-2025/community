import { ChevronLeft, Download, List, Printer, RotateCcw, X } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getPreview, type Preview as PreviewT } from '../api';
import { Cover } from './Cover';
import { TextSizeSheet } from './TextSizeSheet';
import '../memoir-reader.css';

type Pt = [number, number];

function clipHalfPlane(pts: Pt[], mx: number, my: number, nx: number, ny: number, keepPositive: boolean): Pt[] {
  const out: Pt[] = [];
  const sign = keepPositive ? 1 : -1;
  const dist = (p: Pt) => sign * ((p[0] - mx) * nx + (p[1] - my) * ny);
  for (let i = 0; i < pts.length; i += 1) {
    const cur = pts[i];
    const prev = pts[(i + pts.length - 1) % pts.length];
    const dc = dist(cur);
    const dp = dist(prev);
    const curIn = dc >= 0;
    const prevIn = dp >= 0;
    if (curIn !== prevIn) {
      const denom = dp - dc;
      const t = Math.abs(denom) > 1e-6 ? dp / denom : 0.5;
      out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
    }
    if (curIn) out.push(cur);
  }
  return out;
}

function toPolyCss(pts: Pt[]): string {
  return `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(', ')})`;
}

interface CurlGeom {
  frontClip: string;
  foldedClip: string;
  reflectedClip: string;
  reflectMatrix: string;
  creaseMidX: number;
  creaseMidY: number;
  normalDeg: number;
  shadowStrength: number;
  backShadowOpacity: number;
}

/** 精确物理折页几何：根据页面尺寸 (w, h)、翻页进度 progress ∈ (0,1) 与抬角 lift 计算真实纸页折痕、对称背面与投影 */
function computeCurlGeometry(w: number, h: number, progress: number, lift: number): CurlGeom | null {
  if (w < 10 || h < 10 || progress <= 0.002 || progress >= 0.998) return null;
  const p = Math.max(0.004, Math.min(0.996, progress));
  // 纸角从右下角 (w, h) 平滑拉向左书脊外 (-w, h)，使折痕线正好从 x=w 扫过全页到 x=0
  const px = w - p * w * 2.02;
  const arc = Math.sin(Math.max(0.06, Math.min(0.995, p)) * Math.PI);
  const py = h - Math.max(0.03, Math.min(0.55, lift)) * arc * h * 0.62;

  const mx = (w + px) * 0.5;
  const my = (h + py) * 0.5;
  const vx = w - px;
  const vy = h - py;
  const len = Math.hypot(vx, vy);
  if (len < 1) return null;
  const nx = vx / len;
  const ny = vy / len;

  const rect: Pt[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const frontPoly = clipHalfPlane(rect, mx, my, nx, ny, false);
  const foldedPoly = clipHalfPlane(rect, mx, my, nx, ny, true);
  if (frontPoly.length < 3 || foldedPoly.length < 3) return null;

  const reflectedPoly: Pt[] = foldedPoly.map(([x, y]) => {
    const d = 2 * ((x - mx) * nx + (y - my) * ny);
    return [x - d * nx, y - d * ny];
  });

  // 取折痕线两端点中点，使光影渐变带始终精准贴合折痕
  const onCrease = foldedPoly.filter(([x, y]) => Math.abs((x - mx) * nx + (y - my) * ny) < 1.5);
  const creaseMidX = onCrease.length >= 2 ? (onCrease[0][0] + onCrease[onCrease.length - 1][0]) * 0.5 : mx;
  const creaseMidY = onCrease.length >= 2 ? (onCrease[0][1] + onCrease[onCrease.length - 1][1]) * 0.5 : my;

  const a = 1 - 2 * nx * nx;
  const b = -2 * nx * ny;
  const c = b;
  const d = 1 - 2 * ny * ny;
  const k = 2 * (mx * nx + my * ny);
  const e = k * nx;
  const f = k * ny;

  return {
    frontClip: toPolyCss(frontPoly),
    foldedClip: toPolyCss(foldedPoly),
    reflectedClip: toPolyCss(reflectedPoly),
    reflectMatrix: `matrix(${a.toFixed(5)}, ${b.toFixed(5)}, ${c.toFixed(5)}, ${d.toFixed(5)}, ${e.toFixed(2)}, ${f.toFixed(2)})`,
    creaseMidX,
    creaseMidY,
    normalDeg: (Math.atan2(ny, nx) * 180) / Math.PI,
    shadowStrength: Math.min(1, Math.sin(p * Math.PI) * 1.15 + 0.15),
    backShadowOpacity: Math.min(1, p * 4.5) * Math.min(1, (1 - p) * 4.5),
  };
}

interface BookPage {
  id: string;
  kind: 'front' | 'content';
  chapterIdx?: number;
  chapterTitle?: string;
  isChapterStart?: boolean;
  paragraphs?: { no: number; text: string }[];
  photo?: { id: number; url: string; caption: string };
}

function escapeHtml(raw: string) {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(new Error('读取照片失败'));
    r.readAsDataURL(blob);
  });
}

function PlateImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const url = retry > 0 ? `${src}${src.includes('?') ? '&' : '?'}retry=${retry}` : src;
  if (failed) {
    return (
      <button
        type="button"
        className="mm-img-retry"
        onClick={() => {
          setFailed(false);
          setRetry((r) => r + 1);
        }}
      >
        <RotateCcw size={14} /> 图片加载失败 · 点此重试
      </button>
    );
  }
  return <img src={url} alt={alt} decoding="sync" draggable={false} onError={() => setFailed(true)} />;
}

/** 将回忆录自动排布为沉浸式古典单页书本（每页约 230-280 字，完整适配一屏无需上下滚动） */
function paginateBook(book: PreviewT, fontSize: number): { pages: BookPage[]; chapterStarts: number[] } {
  const pages: BookPage[] = [{ id: 'front', kind: 'front' }];
  const chapterStarts: number[] = [];
  const budget = Math.max(85, Math.round(245 * (16.5 / fontSize) ** 1.65));

  for (let ci = 0; ci < book.pages.length; ci += 1) {
    const chap = book.pages[ci];
    chapterStarts.push(pages.length);
    const rawParas = chap.text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let curParas: { no: number; text: string }[] = [];
    let curChars = 0;
    let firstOfChap = true;

    const flush = (photo?: { id: number; url: string; caption: string }) => {
      if (!curParas.length && !photo) return;
      pages.push({
        id: `c${chap.id}-p${pages.length}`,
        kind: 'content',
        chapterIdx: ci,
        chapterTitle: chap.title,
        isChapterStart: firstOfChap,
        paragraphs: curParas,
        photo,
      });
      curParas = [];
      curChars = 0;
      firstOfChap = false;
    };

    const firstBudget = Math.max(130, budget - 48);
    rawParas.forEach((txt, pi) => {
      const limit = firstOfChap ? firstBudget : budget;
      if (curParas.length > 0 && curChars + txt.length > limit) {
        flush();
      }
      curParas.push({ no: pi + 1, text: txt });
      curChars += txt.length + 18;
    });

    if (chap.photo_list.length > 0) {
      const [firstPhoto, ...restPhotos] = chap.photo_list;
      if (curChars <= budget * 0.45) {
        flush(firstPhoto);
      } else {
        flush();
        flush(firstPhoto);
      }
      for (const extra of restPhotos) {
        flush(extra);
      }
    } else {
      flush();
    }
  }

  return { pages, chapterStarts };
}

function renderSheet(page: BookPage, book: PreviewT, pageIndex: number, totalPages: number) {
  if (page.kind === 'front') {
    return (
      <>
        <div className="mr-content">
          <div className="mr-front-page">
            <span className="mr-front-kicker">FAMILY MEMOIR · 家族回忆录</span>
            <Cover book={book} />
            <h1 className="mr-front-title">{book.title}</h1>
            {book.narrator && <p className="mr-front-narrator">{book.narrator} 口述</p>}
            <p className="mr-front-meta">
              共 {book.pages.length} 章 · {totalPages} 页
            </p>
            <p className="mr-front-tip">向左拖拽右下角翻开书页</p>
          </div>
        </div>
        <div className="mr-folio">
          <span>{book.title}</span>
          <span>1 / {totalPages}</span>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="mr-content">
        {page.isChapterStart ? (
          <header className="mr-chap-head">
            <h2 className="mr-chap-title">第 {(page.chapterIdx ?? 0) + 1} 章</h2>
            <p className="mr-chap-sub">{page.chapterTitle}</p>
          </header>
        ) : (
          <div className="mr-running-head">
            第 {(page.chapterIdx ?? 0) + 1} 章 · {page.chapterTitle}
          </div>
        )}
        <div className="mr-body">
          {page.paragraphs?.map((p) => (
            <p key={p.no} className="mr-para">
              <span className="mr-verse-no">{p.no}</span>
              {p.text}
            </p>
          ))}
        </div>
        {page.photo && (
          <figure className="mr-plate">
            <PlateImage src={page.photo.url} alt={page.photo.caption} />
            {page.photo.caption && <figcaption>{page.photo.caption}</figcaption>}
          </figure>
        )}
      </div>
      <div className="mr-folio">
        <span>{page.chapterTitle}</span>
        <span>
          {pageIndex + 1} / {totalPages}
        </span>
      </div>
    </>
  );
}

/** 家族回忆录 · 沉浸式古典 3D 卷页阅读器（1:1 遵循 bible-reading-page 规范） */
export default function Preview() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [book, reload, error] = useLoad(() => getPreview(id), [id]);
  const [exporting, setExporting] = useState(false);
  const [fontSize, setFontSize] = useState(18);
  const [pageIdx, setPageIdx] = useState(0);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [textSizeOpen, setTextSizeOpen] = useState(false);

  // 实时 3D 卷页状态：dir='next' 表示正向揭开当前页；dir='prev' 表示从左向右翻回上一页
  const [curl, setCurl] = useState<{ dir: 'next' | 'prev'; progress: number; lift: number } | null>(null);
  const [stageSize, setStageSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));
  const animRef = useRef<number>(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    dir: 'next' | 'prev' | null;
    moved: boolean;
  } | null>(null);
  const toast = useToast();

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setStageSize({ w: r.width, h: r.height });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(animRef.current);
    };
  }, []);

  const paginated = useMemo(() => (book ? paginateBook(book, fontSize) : null), [book, fontSize]);
  const pages = paginated?.pages ?? [];
  const totalPages = pages.length;
  const safeIdx = Math.max(0, Math.min(pageIdx, Math.max(0, totalPages - 1)));

  const animateCurl = useCallback(
    (
      dir: 'next' | 'prev',
      from: number,
      to: number,
      fromLift: number,
      toLift: number,
      durationMs: number,
      onFinish: () => void,
    ) => {
      cancelAnimationFrame(animRef.current);
      const t0 = performance.now();
      const step = (now: number) => {
        const raw = Math.min(1, (now - t0) / Math.max(1, durationMs));
        const eased = 1 - (1 - raw) ** 3;
        const p = from + (to - from) * eased;
        const lift = fromLift + (toLift - fromLift) * eased;
        setCurl({ dir, progress: p, lift });
        if (raw < 1) {
          animRef.current = requestAnimationFrame(step);
        } else {
          setCurl(null);
          onFinish();
        }
      };
      animRef.current = requestAnimationFrame(step);
    },
    [],
  );

  const flipNext = useCallback(
    (startProgress = 0.045, startLift = 0.24) => {
      if (safeIdx >= totalPages - 1) return;
      setChromeOpen(false);
      animateCurl('next', startProgress, 1, startLift, 0.16, Math.round(440 * (1 - startProgress * 0.55)), () => {
        setPageIdx((i) => Math.min(totalPages - 1, i + 1));
      });
    },
    [safeIdx, totalPages, animateCurl],
  );

  const flipPrev = useCallback(
    (startProgress = 0.99, startLift = 0.2) => {
      if (safeIdx <= 0) return;
      setChromeOpen(false);
      // 终点精准对齐静息态右下角微卷（progress=0.042, lift=0.34），落地交接零跳动
      animateCurl(
        'prev',
        startProgress,
        0.042,
        startLift,
        0.34,
        Math.round(400 * Math.max(0.35, startProgress)),
        () => {
          setPageIdx((i) => Math.max(0, i - 1));
        },
      );
    },
    [safeIdx, animateCurl],
  );

  const onPointerDown = (e: RPointerEvent) => {
    if (tocOpen || textSizeOpen) return;
    if (
      (e.target as HTMLElement | null)?.closest('button, a, .mr-chrome-top, .mr-chrome-bot, .mr-toc-mask, .mr-ts-mask')
    )
      return;
    cancelAnimationFrame(animRef.current);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      dir: null,
      moved: false,
    };
  };

  const onPointerMove = (e: RPointerEvent) => {
    const d = dragRef.current;
    const stage = stageRef.current;
    if (!d || !stage) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 0.7) {
      d.moved = true;
      setChromeOpen(false);
      if (dx < 0 && safeIdx < totalPages - 1) d.dir = 'next';
      else if (dx > 0 && safeIdx > 0) d.dir = 'prev';
    }
    if (!d.moved || !d.dir) return;
    const r = stage.getBoundingClientRect();
    const w = Math.max(1, r.width);
    const h = Math.max(1, r.height);
    // 手指垂直位置映射到纸页自然抬角（手指越靠上，斜角越明显）
    const relFromBottom = (r.bottom - e.clientY) / h;
    const lift = Math.max(0.1, Math.min(0.46, 0.12 + relFromBottom * 0.42));
    if (d.dir === 'next') {
      const p = Math.max(0.02, Math.min(0.992, 0.045 + (-dx * 1.05) / w));
      setCurl({ dir: 'next', progress: p, lift });
    } else {
      const p = Math.max(0.008, Math.min(0.992, 1 - (dx * 1.05) / w));
      setCurl({ dir: 'prev', progress: p, lift });
    }
  };

  const onPointerUp = (e: RPointerEvent) => {
    const d = dragRef.current;
    const stage = stageRef.current;
    dragRef.current = null;
    if (!d || !stage) return;

    if (!d.moved) {
      const r = stage.getBoundingClientRect();
      const relX = (e.clientX - r.left) / Math.max(1, r.width);
      if (relX > 0.72 && safeIdx < totalPages - 1) {
        flipNext(0.045, 0.24);
      } else if (relX < 0.28 && safeIdx > 0) {
        flipPrev(0.99, 0.2);
      } else {
        setChromeOpen((v) => !v);
      }
      return;
    }

    if (!d.dir) return;
    const dtMs = Math.max(1, performance.now() - d.startTime);
    const dx = e.clientX - d.startX;
    const vel = Math.abs(dx) / dtMs;
    const curP = curl?.progress ?? (d.dir === 'next' ? 0.045 : 0.99);
    const curLift = curl?.lift ?? 0.24;

    if (d.dir === 'next') {
      if (curP > 0.26 || vel > 0.45) {
        flipNext(curP, curLift);
      } else {
        animateCurl('next', curP, 0.045, curLift, 0.34, 240, () => {});
      }
    } else if (curP < 0.74 || vel > 0.45) {
      flipPrev(curP, curLift);
    } else {
      animateCurl('prev', curP, 1, curLift, 0.16, 240, () => {});
    }
  };

  const exportOfflineBook = async (target: PreviewT) => {
    setExporting(true);
    try {
      const headers = { Authorization: `Bearer ${tokenStore.get()}` };
      const chapterHtml: string[] = [];
      let skipped = 0;
      for (let i = 0; i < target.pages.length; i += 1) {
        const chap = target.pages[i];
        const paras = chap.text
          .split(/\n+/)
          .filter((x) => x.trim())
          .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
          .join('');
        const plates: string[] = [];
        for (const p of chap.photo_list) {
          try {
            const photo = new URL(p.url, window.location.href);
            const res = await fetch(
              photo,
              photo.origin === window.location.origin ? { headers } : { credentials: 'omit' },
            );
            if (res.ok) {
              const dataUri = await blobToDataUrl(await res.blob());
              plates.push(
                `<figure><img src="${dataUri}" alt="${escapeHtml(p.caption)}">${
                  p.caption ? `<figcaption>${escapeHtml(p.caption)}</figcaption>` : ''
                }</figure>`,
              );
            }
          } catch {
            // 单张照片失败不阻断导出
          }
        }
        skipped += chap.photo_list.length - plates.length;
        chapterHtml.push(
          `<article class="paper"><span>第${i + 1}章</span><h2>${escapeHtml(chap.title)}</h2>${paras}${
            plates.length ? `<div class="plates">${plates.join('')}</div>` : ''
          }${chap.ai_footer ? `<small class="ai">${escapeHtml(chap.ai_footer)}</small>` : ''}</article>`,
        );
      }
      const html =
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` +
        `<title>《${escapeHtml(target.title)}》· 家族回忆录离线传家版</title>` +
        '<style>' +
        'body{margin:0;padding:24px 14px 56px;background:#f7f7f7;color:#2b2b2b;overflow-wrap:anywhere;font:17px/1.85 "Noto Serif SC","Songti SC",serif}' +
        '.paper{max-width:42rem;margin:0 auto 20px;padding:32px 26px;border-bottom:1px solid #e7e4d8}' +
        '.front{text-align:center;padding:56px 24px}.front h1{font-size:30px;margin:12px 0;color:#de6b74}' +
        'p{text-indent:2em;margin:0 0 .7em}.plates{display:grid;gap:12px;margin:18px 0}' +
        'figure{margin:0;padding:8px;background:#fff;border:1px solid #ece3d5}img{width:100%;display:block}' +
        'figcaption{text-align:center;font-size:14px;color:#6d5b49;margin-top:6px}.ai{display:block;text-align:right;color:#8a7865}' +
        '</style></head><body>' +
        `<article class="paper front"><small>家族回忆录 · 离线传家版</small><h1>${escapeHtml(target.title)}</h1>` +
        `${target.narrator ? `<div>${escapeHtml(target.narrator)} 口述</div>` : ''}</article>` +
        `${chapterHtml.join('')}</body></html>`;

      const safeTitle = (target.title.trim() || '家族回忆录').replace(/[\\/:*?"<>|]+/g, '_');
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeTitle}-离线传家版.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      if (skipped > 0) toast(`已导出，但有 ${skipped} 张照片未能保存`, 'err');
      else toast('已导出离线传家页');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setExporting(false);
    }
  };

  if (error) {
    return (
      <div className="r-page mm-page">
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  if (!book) {
    return (
      <div className="mr-stage">
        <div className="mr-sheet is-top">
          <Skeleton>
            <Sk w="42%" h={22} style={{ margin: '20px auto 24px' }} />
            <Sk w="100%" h={16} style={{ marginBottom: 14 }} />
            <Sk w="96%" h={16} style={{ marginBottom: 14 }} />
            <Sk w="92%" h={16} style={{ marginBottom: 14 }} />
            <Sk w="84%" h={16} />
          </Skeleton>
        </div>
      </div>
    );
  }

  // 计算当前翻页（或静息态右下角微卷）的顶层页、底层页与精确物理折页几何
  const topIdx = curl?.dir === 'prev' ? Math.max(0, safeIdx - 1) : safeIdx;
  const underIdx = curl?.dir === 'prev' ? safeIdx : Math.min(totalPages - 1, safeIdx + 1);
  const canRestCorner = !curl && safeIdx < totalPages - 1;
  const geom = curl
    ? computeCurlGeometry(stageSize.w, stageSize.h, curl.progress, curl.lift)
    : canRestCorner
      ? computeCurlGeometry(stageSize.w, stageSize.h, 0.042, 0.34)
      : null;
  // 当翻页进度接近 1.0 且多边形已被完全掀离时，隐藏顶层页防止 iOS Safari 丢弃 clip-path 闪现整页
  const topPeeledAway = Boolean(curl && !geom && curl.progress > 0.5);

  const stageStyle = { '--mr-fs': `${fontSize}px` } as CSSProperties;

  return (
    <div
      ref={stageRef}
      className={`mr-stage${chromeOpen ? ' is-chrome-open' : ''}`}
      style={stageStyle}
      onPointerDown={tocOpen || textSizeOpen ? undefined : onPointerDown}
      onPointerMove={tocOpen || textSizeOpen ? undefined : onPointerMove}
      onPointerUp={tocOpen || textSizeOpen ? undefined : onPointerUp}
      onPointerCancel={tocOpen || textSizeOpen ? undefined : onPointerUp}
    >
      {/* 底层下一页（翻页或右下角微卷时自然显露） */}
      {pages[underIdx] && underIdx !== topIdx && (
        <article className="mr-sheet is-under">{renderSheet(pages[underIdx], book, underIdx, totalPages)}</article>
      )}

      {/* 底层页定向 3D 落影（精准裁剪在已揭开区域内，沿折痕垂直向外衰减） */}
      {geom && underIdx !== topIdx && (
        <div className="mr-under-shadow-clip" style={{ clipPath: geom.foldedClip }} aria-hidden="true">
          <div
            className="mr-under-shadow-band"
            style={{
              left: `${geom.creaseMidX.toFixed(1)}px`,
              top: `${geom.creaseMidY.toFixed(1)}px`,
              transform: `translate(0, -50%) rotate(${geom.normalDeg.toFixed(2)}deg)`,
              opacity: geom.shadowStrength,
            }}
          />
        </div>
      )}

      {/* 顶层当前页（沿折痕精准裁剪，左侧保留书页，右下剥离卷起；已完全掀离时不渲染以防闪现） */}
      {pages[topIdx] && !topPeeledAway && (
        <article className="mr-sheet is-top" style={geom ? { clipPath: geom.frontClip } : undefined}>
          {renderSheet(pages[topIdx], book, topIdx, totalPages)}
          {geom && (
            <div
              className="mr-front-crease"
              style={{
                left: `${geom.creaseMidX.toFixed(1)}px`,
                top: `${geom.creaseMidY.toFixed(1)}px`,
                transform: `translate(-100%, -50%) rotate(${geom.normalDeg.toFixed(2)}deg)`,
                opacity: geom.shadowStrength,
              }}
              aria-hidden="true"
            />
          )}
        </article>
      )}

      {/* 真实对称映射的 3D 卷起纸背（精准三角形/梯形折叶 + 淡透镜像字迹 + 圆柱高光 + 轮廓投影） */}
      {geom && pages[topIdx] && (
        <div
          className="mr-curl-back-wrap"
          style={{
            filter: `drop-shadow(${(-6 * geom.shadowStrength).toFixed(1)}px ${(4 * geom.shadowStrength).toFixed(1)}px ${(14 * geom.shadowStrength).toFixed(1)}px rgba(0, 0, 0, ${(0.2 * geom.shadowStrength).toFixed(2)}))`,
          }}
          aria-hidden="true"
        >
          <div className="mr-curl-back" style={{ clipPath: geom.reflectedClip }}>
            <div
              className="mr-curl-ghost mr-sheet"
              style={{
                transformOrigin: '0 0',
                transform: geom.reflectMatrix,
              }}
            >
              {renderSheet(pages[topIdx], book, topIdx, totalPages)}
            </div>
            <div
              className="mr-curl-sheen"
              style={{
                left: `${geom.creaseMidX.toFixed(1)}px`,
                top: `${geom.creaseMidY.toFixed(1)}px`,
                transform: `translate(-100%, -50%) rotate(${geom.normalDeg.toFixed(2)}deg)`,
              }}
            />
          </div>
        </div>
      )}

      {/* 隐藏式轻触浮现顶部栏 */}
      <header className={`mr-chrome-top${chromeOpen ? ' is-on' : ''}`}>
        <button
          type="button"
          className="mr-pill-btn is-icon"
          aria-label="返回回忆录"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`${BASE}/book/${id}`);
          }}
        >
          <ChevronLeft size={20} strokeWidth={2.2} />
        </button>
        <span className="mr-chrome-title">{book.title}</span>
        <button
          type="button"
          className="mr-pill-btn"
          onClick={(e) => {
            e.stopPropagation();
            setTocOpen(true);
            setChromeOpen(false);
          }}
        >
          <List size={15} strokeWidth={2.2} />
          目录
        </button>
      </header>

      {/* 隐藏式轻触浮现底部控制栏 */}
      <footer className={`mr-chrome-bot${chromeOpen ? ' is-on' : ''}`}>
        <div className="mr-chrome-row">
          <button
            type="button"
            className="mr-pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              dragRef.current = null;
              setCurl(null);
              setTextSizeOpen(true);
              setChromeOpen(false);
            }}
          >
            Aa 字体
          </button>
          <button
            type="button"
            className="mr-pill-btn"
            disabled={exporting}
            onClick={(e) => {
              e.stopPropagation();
              void exportOfflineBook(book);
            }}
          >
            <Download size={14} strokeWidth={2.2} />
            {exporting ? '保存中…' : '保存离线页'}
          </button>
          <Link
            to={`${BASE}/book/${book.id}/print`}
            className="mr-pill-btn is-primary"
            onClick={(e) => e.stopPropagation()}
          >
            <Printer size={14} strokeWidth={2.2} />
            印制成书
          </Link>
        </div>
      </footer>

      {/* 1:1 复刻 Text Size Preview 悬浮纯白字号调节弹窗 */}
      {textSizeOpen && (
        <TextSizeSheet
          bookTitle={book.title}
          chapterLabel={
            pages[safeIdx]?.chapterTitle
              ? `第 ${(pages[safeIdx]?.chapterIdx ?? 0) + 1} 章`
              : book.pages[0]?.title
                ? '第 1 章'
                : '全书'
          }
          sampleText={
            pages[safeIdx]?.paragraphs?.map((p) => p.text).join('') ||
            book.pages[pages[safeIdx]?.chapterIdx ?? 0]?.text ||
            book.pages[0]?.text ||
            ''
          }
          value={fontSize}
          estimatePages={(s) => paginateBook(book, s).pages.length}
          onChange={setFontSize}
          onClose={() => setTextSizeOpen(false)}
        />
      )}

      {/* 目录抽屉 */}
      {tocOpen && (
        <TocSheet
          title={book.title}
          safeIdx={safeIdx}
          activeChapterIdx={pages[safeIdx]?.chapterIdx}
          chapters={book.pages}
          chapterStarts={paginated?.chapterStarts}
          onSelect={(targetPage) => {
            setPageIdx(targetPage);
            setTocOpen(false);
          }}
          onClose={() => setTocOpen(false)}
        />
      )}
    </div>
  );
}

function TocSheet({
  title,
  safeIdx,
  activeChapterIdx,
  chapters,
  chapterStarts,
  onSelect,
  onClose,
}: {
  title: string;
  safeIdx: number;
  activeChapterIdx: number | undefined;
  chapters: PreviewT['pages'];
  chapterStarts: number[] | undefined;
  onSelect: (page: number) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const btnMap = useRef(new Map<string, HTMLButtonElement>());
  const activeKey = safeIdx === 0 ? 'cover' : `ch-${activeChapterIdx ?? -1}`;
  const [thumb, setThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const readyRef = useRef(false);
  const [anim, setAnim] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const btn = btnMap.current.get(activeKey);
      if (!btn) {
        setThumb(null);
        return;
      }
      const li = btn.parentElement;
      const x = (li?.offsetLeft ?? 0) + btn.offsetLeft;
      const y = (li?.offsetTop ?? 0) + btn.offsetTop;
      setThumb({ x, y, w: btn.offsetWidth, h: btn.offsetHeight });
      if (!readyRef.current) {
        readyRef.current = true;
        requestAnimationFrame(() => setAnim(true));
      }
    };
    measure();
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeKey]);

  return (
    <div className="mr-toc-mask">
      <button
        type="button"
        aria-label="关闭目录"
        style={{ position: 'absolute', inset: 0, border: 0, background: 'transparent', padding: 0 }}
        onClick={onClose}
      />
      <div className="mr-toc-sheet" role="dialog" aria-label="目录" style={{ position: 'relative', zIndex: 1 }}>
        <span className="mr-toc-grab" aria-hidden="true" />
        <div className="mr-toc-head">
          <h3>目录 · {title}</h3>
          <button type="button" className="mr-pill-btn is-icon" aria-label="关闭目录" onClick={onClose}>
            <X size={17} strokeWidth={2.2} />
          </button>
        </div>
        <ul ref={listRef} className="mr-toc-list">
          {thumb && (
            <span
              className={`ap-chip-thumb mr-toc-thumb${anim ? ' is-anim' : ''}`}
              aria-hidden="true"
              style={{
                width: thumb.w,
                height: thumb.h,
                transform: `translate3d(${thumb.x}px, ${thumb.y}px, 0)`,
              }}
            />
          )}
          <li>
            <button
              ref={(node) => {
                if (node) btnMap.current.set('cover', node);
                else btnMap.current.delete('cover');
              }}
              type="button"
              className={safeIdx === 0 ? 'is-on' : undefined}
              onClick={() => onSelect(0)}
            >
              <span>扉页</span>
              <small>第 1 页</small>
            </button>
          </li>
          {chapters.map((c, ci) => {
            const targetPage = chapterStarts?.[ci] ?? 1;
            const key = `ch-${ci}`;
            const isOn = activeChapterIdx === ci;
            return (
              <li key={c.id}>
                <button
                  ref={(node) => {
                    if (node) btnMap.current.set(key, node);
                    else btnMap.current.delete(key);
                  }}
                  type="button"
                  className={isOn ? 'is-on' : undefined}
                  onClick={() => onSelect(targetPage)}
                >
                  <span>
                    第 {ci + 1} 章 · {c.title}
                  </span>
                  <small>第 {targetPage + 1} 页</small>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
