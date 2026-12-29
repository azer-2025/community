import { ChevronLeft, Download, List, Printer, RotateCcw, X } from 'lucide-react';
import { type CSSProperties, type PointerEvent as RPointerEvent, useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getPreview, type Preview as PreviewT } from '../api';
import { Cover } from './Cover';
import '../memoir-reader.css';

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
  return <img src={url} alt={alt} loading="lazy" draggable={false} onError={() => setFailed(true)} />;
}

/** 将回忆录自动排布为沉浸式古典单页书本（每页约 230-280 字，完整适配一屏无需上下滚动） */
function paginateBook(book: PreviewT, fontSize: number): { pages: BookPage[]; chapterStarts: number[] } {
  const pages: BookPage[] = [{ id: 'front', kind: 'front' }];
  const chapterStarts: number[] = [];
  const budget = fontSize >= 18 ? 200 : fontSize <= 15 ? 290 : 245;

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
  const [fontSize, setFontSize] = useState(16.5);
  const [pageIdx, setPageIdx] = useState(0);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);

  // 实时 3D 卷页状态：dir='next' 表示正向揭开当前页；dir='prev' 表示从左向右翻回上一页
  const [curl, setCurl] = useState<{ dir: 'next' | 'prev'; progress: number } | null>(null);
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

  const paginated = useMemo(() => (book ? paginateBook(book, fontSize) : null), [book, fontSize]);
  const pages = paginated?.pages ?? [];
  const totalPages = pages.length;
  const safeIdx = Math.max(0, Math.min(pageIdx, Math.max(0, totalPages - 1)));

  const animateCurl = useCallback(
    (dir: 'next' | 'prev', from: number, to: number, durationMs: number, onFinish: () => void) => {
      cancelAnimationFrame(animRef.current);
      const t0 = performance.now();
      const step = (now: number) => {
        const raw = Math.min(1, (now - t0) / Math.max(1, durationMs));
        const eased = 1 - (1 - raw) ** 3;
        const p = from + (to - from) * eased;
        setCurl({ dir, progress: p });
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
    (startProgress = 0) => {
      if (safeIdx >= totalPages - 1) return;
      setChromeOpen(false);
      animateCurl('next', startProgress, 1, Math.round(390 * (1 - startProgress * 0.6)), () => {
        setPageIdx((i) => Math.min(totalPages - 1, i + 1));
      });
    },
    [safeIdx, totalPages, animateCurl],
  );

  const flipPrev = useCallback(
    (startProgress = 1) => {
      if (safeIdx <= 0) return;
      setChromeOpen(false);
      animateCurl('prev', startProgress, 0, Math.round(360 * Math.max(0.35, startProgress)), () => {
        setPageIdx((i) => Math.max(0, i - 1));
      });
    },
    [safeIdx, animateCurl],
  );

  const onPointerDown = (e: RPointerEvent) => {
    if (tocOpen) return;
    if ((e.target as HTMLElement | null)?.closest('button, a, .mr-chrome-top, .mr-chrome-bot, .mr-toc-mask')) return;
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
    if (!d.moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 0.8) {
      d.moved = true;
      setChromeOpen(false);
      if (dx < 0 && safeIdx < totalPages - 1) d.dir = 'next';
      else if (dx > 0 && safeIdx > 0) d.dir = 'prev';
    }
    if (!d.moved || !d.dir) return;
    const w = Math.max(1, stage.clientWidth);
    if (d.dir === 'next') {
      const p = Math.max(0.01, Math.min(0.99, (-dx * 1.15) / w));
      setCurl({ dir: 'next', progress: p });
    } else {
      const p = Math.max(0.01, Math.min(0.99, 1 - (dx * 1.15) / w));
      setCurl({ dir: 'prev', progress: p });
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
        flipNext(0);
      } else if (relX < 0.28 && safeIdx > 0) {
        flipPrev(1);
      } else {
        setChromeOpen((v) => !v);
      }
      return;
    }

    if (!d.dir) return;
    const dtMs = Math.max(1, performance.now() - d.startTime);
    const dx = e.clientX - d.startX;
    const vel = Math.abs(dx) / dtMs;
    const curP = curl?.progress ?? (d.dir === 'next' ? 0 : 1);

    if (d.dir === 'next') {
      if (curP > 0.24 || vel > 0.45) {
        flipNext(curP);
      } else {
        animateCurl('next', curP, 0, 220, () => {});
      }
    } else if (curP < 0.76 || vel > 0.45) {
      flipPrev(curP);
    } else {
      animateCurl('prev', curP, 1, 220, () => {});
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

  // 计算当前翻页时的顶层页、底层页与 3D 卷页几何参数
  const topIdx = curl?.dir === 'prev' ? Math.max(0, safeIdx - 1) : safeIdx;
  const underIdx = curl?.dir === 'prev' ? safeIdx : Math.min(totalPages - 1, safeIdx + 1);
  const p = curl ? curl.progress : 0;

  // 剥离斜线裁剪：右下角向左上方自然卷起
  const bottomCutX = 100 - p * 124;
  const topCutX = 100 - Math.max(0, p - 0.14) * 124;
  const topClip = curl
    ? `polygon(0% 0%, ${Math.max(0, topCutX)}% 0%, ${Math.max(0, bottomCutX)}% 100%, 0% 100%)`
    : undefined;

  // 卷起纸背三角折叶尺寸与位置
  const flapW = Math.min(54, Math.max(12, p * 44));
  const flapH = Math.min(96, Math.max(18, 22 + p * 84));
  const flapLeft = Math.max(-8, bottomCutX - flapW * 0.25);

  const stageStyle = { '--mr-fs': `${fontSize}px` } as CSSProperties;

  return (
    <div
      ref={stageRef}
      className="mr-stage"
      style={stageStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* 底层下一页（翻页时自然显露） */}
      {pages[underIdx] && underIdx !== topIdx && (
        <article className="mr-sheet is-under">
          {renderSheet(pages[underIdx], book, underIdx, totalPages)}
          {curl && <div className="mr-under-shadow" style={{ opacity: Math.min(1, (1 - p) * 1.15) }} />}
        </article>
      )}

      {/* 顶层当前页（随手指实时 3D 卷起剥离） */}
      {pages[topIdx] && (
        <article className="mr-sheet is-top" style={topClip ? { clipPath: topClip } : undefined}>
          {renderSheet(pages[topIdx], book, topIdx, totalPages)}
        </article>
      )}

      {/* 3D 卷起纸页背面折叶 */}
      {curl && p > 0.01 && p < 0.99 && (
        <div
          className="mr-curl-flap"
          style={{
            left: `${flapLeft}%`,
            bottom: 0,
            width: `${flapW}%`,
            height: `${flapH}%`,
            transform: `skewX(${(-10 * (1 - p)).toFixed(1)}deg) rotate(${(-6 * (1 - p)).toFixed(1)}deg)`,
          }}
          aria-hidden="true"
        />
      )}

      {/* 静息态右下角微卷折角提示 */}
      {!curl && safeIdx < totalPages - 1 && <div className="mr-corner-hint" aria-hidden="true" />}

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
              setFontSize((s) => Math.max(14.5, s - 1));
            }}
          >
            A-
          </button>
          <button
            type="button"
            className="mr-pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              setFontSize((s) => Math.min(19.5, s + 1));
            }}
          >
            A+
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

      {/* 目录抽屉 */}
      {tocOpen && (
        <div className="mr-toc-mask">
          <button
            type="button"
            aria-label="关闭目录"
            style={{ position: 'absolute', inset: 0, border: 0, background: 'transparent', padding: 0 }}
            onClick={() => setTocOpen(false)}
          />
          <div className="mr-toc-sheet" role="dialog" aria-label="目录" style={{ position: 'relative', zIndex: 1 }}>
            <div className="mr-toc-head">
              <h3>目录 · {book.title}</h3>
              <button
                type="button"
                className="mr-pill-btn is-icon"
                aria-label="关闭目录"
                onClick={() => setTocOpen(false)}
              >
                <X size={17} strokeWidth={2.2} />
              </button>
            </div>
            <ul className="mr-toc-list">
              <li>
                <button
                  type="button"
                  className={safeIdx === 0 ? 'is-on' : undefined}
                  onClick={() => {
                    setPageIdx(0);
                    setTocOpen(false);
                  }}
                >
                  <span>扉页</span>
                  <small>第 1 页</small>
                </button>
              </li>
              {book.pages.map((c, ci) => {
                const targetPage = paginated?.chapterStarts[ci] ?? 1;
                const isOn = pages[safeIdx]?.chapterIdx === ci;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={isOn ? 'is-on' : undefined}
                      onClick={() => {
                        setPageIdx(targetPage);
                        setTocOpen(false);
                      }}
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
      )}
    </div>
  );
}
