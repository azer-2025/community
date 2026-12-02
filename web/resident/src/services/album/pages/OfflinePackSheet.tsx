import { Archive, Check, Download } from 'lucide-react';
import { useState } from 'react';
import { api, tokenStore } from '../../../api/client';
import { Button, useToast } from '../../../components';
import { Sheet } from '../sheet';
import type { Story } from './PhotoStories';

export async function copyText(value: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // 回退到选区复制
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = value;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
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
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读取媒体数据失败'));
    reader.readAsDataURL(blob);
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export interface OfflinePackPhotoMeta {
  id: number;
  year: number | null;
  place: string;
  people: string;
  taken_at: string | null;
  uploader: string;
}

/** 共同回忆册「自包含离线传家纪念包」下载向导（FE-43）：优先走后端 ZIP 接口，未挂载时前端本地合成免联网单文件画册。 */
export function OfflinePackSheet({
  bookId,
  memoryTitle,
  items,
  photos,
  onClose,
}: {
  bookId: number;
  memoryTitle: string;
  items: { photo_id: number; caption: string }[];
  photos: OfflinePackPhotoMeta[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [includeAudio, setIncludeAudio] = useState(true);
  const [busy, setBusy] = useState(false);
  const [stepText, setStepText] = useState('');
  const [doneFile, setDoneFile] = useState('');

  const safeName = (memoryTitle.trim() || '家庭回忆册').replace(/[\\/:*?"<>|]+/g, '_');

  const buildAndDownload = async () => {
    setBusy(true);
    setDoneFile('');
    setStepText('正在请求社区离线打包服务…');
    const authHeaders = { Authorization: `Bearer ${tokenStore.get()}` };

    try {
      const res = await fetch(`/api/album/collections/${bookId}/export-offline`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ include_audio: includeAudio }),
      });

      if (res.ok) {
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await res.json()) as { url?: string; filename?: string };
          if (data.url) {
            const a = document.createElement('a');
            a.href = data.url;
            a.download = data.filename || `${safeName}-离线传家纪念包.zip`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setDoneFile(a.download);
            toast('离线传家纪念包已开始下载');
            return;
          }
        } else {
          const blob = await res.blob();
          const ext = ct.includes('zip') ? 'zip' : 'html';
          const fname = `${safeName}-离线传家纪念包.${ext}`;
          triggerDownload(blob, fname);
          setDoneFile(fname);
          toast('离线传家纪念包已保存');
          return;
        }
      } else if (res.status !== 404 && res.status !== 405) {
        let msg = '打包失败，请稍后重试';
        try {
          const errJson = (await res.json()) as { detail?: string; message?: string };
          msg = errJson.detail || errJson.message || msg;
        } catch {
          // 保留默认提示
        }
        throw new Error(msg);
      }

      // 前端自包含单文件 HTML 画册封装（断网 20 年双击可直接看大图与听原声）
      const sections: string[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        setStepText(`正在封装第 ${i + 1} / ${items.length} 张老照片与说明…`);
        const meta = photos.find((p) => p.id === item.photo_id);
        const imgRes = await fetch(`/api/album/collections/${bookId}/photos/${item.photo_id}/image?full=true`, {
          headers: authHeaders,
        });
        if (!imgRes.ok) continue;
        const imgData = await blobToDataUrl(await imgRes.blob());

        const storyBlocks: string[] = [];
        if (includeAudio) {
          try {
            const stories = await api<Story[]>(`/api/album/collections/${bookId}/photos/${item.photo_id}/stories`);
            for (const st of stories.filter((s) => s.confirmed && (s.allow_publish || s.mine))) {
              const audioRes = await fetch(
                `/api/album/collections/${bookId}/photos/${item.photo_id}/stories/${st.id}/audio`,
                { headers: authHeaders },
              );
              const audioData = audioRes.ok ? await blobToDataUrl(await audioRes.blob()) : '';
              storyBlocks.push(
                `<div class="story"><strong>${escapeHtml(st.narrator)}的原声回忆</strong><p>${escapeHtml(st.text)}</p>${
                  audioData ? `<audio controls preload="metadata" src="${audioData}"></audio>` : ''
                }</div>`,
              );
            }
          } catch {
            // 单张故事不可读时跳过，不阻塞整册导出
          }
        }

        const subline = [meta?.year || meta?.taken_at?.slice(0, 4), meta?.place, meta?.people]
          .filter(Boolean)
          .join(' · ');

        sections.push(
          `<figure class="card"><img src="${imgData}" alt="${escapeHtml(item.caption || '家庭老照片')}">` +
            `<figcaption>${subline ? `<small>${escapeHtml(subline)}</small>` : ''}` +
            `<p>${escapeHtml(item.caption || '珍藏家庭影像')}</p></figcaption>` +
            `${storyBlocks.join('')}</figure>`,
        );
      }

      const exportedDate = new Date().toISOString().slice(0, 10);
      const html =
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'">` +
        `<title>${escapeHtml(memoryTitle)} · 离线传家纪念包</title>` +
        '<style>' +
        'body{font:17px/1.65 "Noto Serif SC","Songti SC",system-ui,sans-serif;max-width:44rem;margin:0 auto;padding:24px 16px 56px;background:#faf8f4;color:#2c2218}' +
        'header{text-align:center;padding:24px 16px;margin-bottom:24px;background:#fffaf2;border:1px solid #e6dccf;border-radius:16px}' +
        'header h1{margin:6px 0 8px;font-size:28px}header small{color:#7a6752;font-size:14px}' +
        '.card{margin:0 0 22px;background:#ffffff;border:1px solid #ebe3d6;border-radius:16px;overflow:hidden}' +
        '.card img{display:block;width:100%;height:auto;background:#f2eee7}' +
        'figcaption{padding:14px 16px}figcaption small{display:block;color:#8a7256;font-size:14px;margin-bottom:4px}' +
        'figcaption p{margin:0;font-size:17px;white-space:pre-wrap}' +
        '.story{margin:0 16px 16px;padding:12px 14px;background:#faf6ef;border-radius:12px;border:1px solid #ece2d2}' +
        '.story strong{display:block;font-size:15px;color:#6e471b;margin-bottom:4px}' +
        '.story p{margin:0 0 8px;white-space:pre-wrap;font-size:16px}audio{width:100%}' +
        'footer{text-align:center;color:#8c7b68;font-size:14px;margin-top:32px}' +
        '</style></head><body>' +
        `<header><small>汉阳澍社区 · 离线传家纪念册</small><h1>${escapeHtml(memoryTitle)}</h1>` +
        `<small>共 ${items.length} 张珍藏照片 · 导出于 ${exportedDate} · 免联网永久可读</small></header>` +
        `<main>${sections.join('')}</main>` +
        '<footer>本文件已内嵌全部照片与已授权原声音频，保存到电脑、U 盘或移动硬盘后无需联网即可直接打开翻阅。</footer>' +
        '</body></html>';

      const fname = `${safeName}-离线传家纪念包.html`;
      triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), fname);
      setDoneFile(fname);
      toast('离线传家纪念包已生成并下载');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      setStepText('');
    }
  };

  return (
    <Sheet title="下载离线传家纪念包" busy={busy} onClose={onClose}>
      <div className="album-book-box album-book-form">
        <div className="album-offline-intro">
          <span className="album-book-icon">
            <Archive size={22} />
          </span>
          <div>
            <strong>断网 20 年后双击仍可看图听原声</strong>
            <small>
              把《{memoryTitle}》选定的 {items.length} 张照片、时间地点人物说明与原声故事封装成免联网画册。
            </small>
          </div>
        </div>
        <label className="album-book-check">
          <input
            type="checkbox"
            checked={includeAudio}
            disabled={busy}
            onChange={(e) => setIncludeAudio(e.target.checked)}
          />
          同时打包已确认且允许导出的家人原声故事音频
        </label>
        {stepText && (
          <p className="album-story-asr-wait" role="status">
            {stepText}
          </p>
        )}
        {doneFile && (
          <p className="album-fix-ok" role="status">
            <Check size={18} /> 已保存：{doneFile}
          </p>
        )}
        <div className="album-row">
          <Button kind="ghost" disabled={busy} onClick={onClose}>
            关闭
          </Button>
          <Button loading={busy} onClick={() => void buildAndDownload()}>
            <Download size={18} /> {doneFile ? '重新下载传家包' : '立即生成并下载'}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
