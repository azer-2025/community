import { Download, Printer, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getPreview, type Preview as PreviewT } from '../api';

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
  return <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

/** 书还没回来：封面页 + 目录页 */
function PreviewSkeleton() {
  return (
    <Skeleton>
      <article className="mm-page-paper mm-front">
        <small>家族回忆录</small>
        <Sk w={190} h={32} r={8} style={{ margin: '4px 0' }} />
        <Sk w={130} h={16} r={5} style={{ margin: '4px 0' }} />
        <i />
        <span>汉阳澍社区 · 家人整理</span>
      </article>
      <article className="mm-page-paper mm-toc">
        <h2>目录</h2>
        <ol>
          {['46%', '46%', '46%'].map((w, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
            <li key={k}>
              <Sk w={w} h={16} r={5} style={{ margin: '3px 0' }} />
              <Sk w={44} h={13} r={5} style={{ margin: '5px 0' }} />
            </li>
          ))}
        </ol>
      </article>
    </Skeleton>
  );
}

/** 成书预览：封面、目录、每章正文和配图，支持保存自包含离线传家网页（FE-43）。 */
export default function Preview() {
  const { id = '' } = useParams();
  const [book, reload, error] = useLoad(() => getPreview(id), [id]);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();

  const exportOfflineBook = async (target: PreviewT) => {
    setExporting(true);
    try {
      const headers = { Authorization: `Bearer ${tokenStore.get()}` };
      const chapterHtml: string[] = [];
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
            const res = await fetch(p.url, { headers });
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
        'body{margin:0;padding:24px 14px 56px;background:#efe9df;color:#3b2a1a;font:17px/1.9 "Noto Serif SC","Songti SC",serif}' +
        '.paper{max-width:42rem;margin:0 auto 20px;padding:32px 26px;background:#fffaf2;border:1px solid #e5d8c5;border-radius:6px}' +
        '.front{text-align:center;padding:56px 24px}.front h1{font-size:30px;margin:12px 0}' +
        'p{text-indent:2em;margin:0 0 .7em}.plates{display:grid;gap:12px;margin:18px 0}' +
        'figure{margin:0;padding:8px;background:#fff;border:1px solid #ece3d5}img{width:100%;display:block}' +
        'figcaption{text-align:center;font-size:14px;color:#6d5b49;margin-top:6px}.ai{display:block;text-align:right;color:#8a7865}' +
        '</style></head><body>' +
        `<article class="paper front"><small>家族回忆录 · 离线永久典藏版</small><h1>${escapeHtml(target.title)}</h1>` +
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
      toast('离线传家版已下载保存');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="r-page mm-page mm-reader">
      <NavBar
        title="成书预览"
        right={
          book && (
            <Link to={`${BASE}/book/${book.id}/print`} className="mm-icon" aria-label="印制成书">
              <Printer size={20} />
            </Link>
          )
        }
      />
      <div className="r-scroll mm-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <PreviewSkeleton />
        ) : (
          <>
            <article className="mm-page-paper mm-front">
              <small>家族回忆录</small>
              <h1>{book.title}</h1>
              {book.narrator && <p>{book.narrator} 口述</p>}
              <i />
              <span>汉阳澍社区 · 家人整理</span>
            </article>
            {book.pages.length === 0 ? (
              <Empty>还没有写好的章节，先去讲一讲、整理一章</Empty>
            ) : (
              <>
                <article className="mm-page-paper mm-toc">
                  <h2>目录</h2>
                  <ol>
                    {book.pages.map((c, i) => (
                      <li key={c.id}>
                        <span>
                          第{i + 1}章 {c.title}
                        </span>
                        <small>{c.words} 字</small>
                      </li>
                    ))}
                  </ol>
                </article>
                {book.pages.map((c, i) => (
                  <article key={c.id} className="mm-page-paper mm-chap">
                    <small>第{i + 1}章</small>
                    <h2>{c.title}</h2>
                    {c.text
                      .split(/\n+/)
                      .filter((x) => x.trim())
                      .map((para, k) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: 段落没有编号，顺序固定、不增删
                        <p key={k}>{para.trim()}</p>
                      ))}
                    {c.photo_list.length > 0 && (
                      <div className={`mm-plates n${Math.min(c.photo_list.length, 3)}`}>
                        {c.photo_list.map((p) => (
                          <figure key={p.id}>
                            <PlateImage src={p.url} alt={p.caption} />
                            {p.caption && <figcaption>{p.caption}</figcaption>}
                          </figure>
                        ))}
                      </div>
                    )}
                    {c.ai_footer && <p className="mm-ai">{c.ai_footer}</p>}
                  </article>
                ))}
                <div className="mm-row center pad">
                  <Button kind="ghost" loading={exporting} onClick={() => void exportOfflineBook(book)}>
                    <Download size={18} />
                    保存离线传家页
                  </Button>
                  <Link to={`${BASE}/book/${book.id}/print`} className="r-btn">
                    <Printer size={18} />
                    印制成书
                  </Link>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
