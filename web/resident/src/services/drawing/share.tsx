import { Copy, ExternalLink, Link2Off, MessageCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, useToast } from '../../components';
import { inWechat } from '../../shell/wechat';
import '../../pay/pay.css';
import { shareUrl, shareWork, unshareWork, type Work } from './api';

/**
 * 分享（B3-33）：生成一个不用登录就能打开的链接，只看得到这一件作品。
 * 使用 createPortal 挂载到 document.body，确保始终贴底全屏居中，不被页面切入动画 transform 影响。
 */
export function ShareSheet({
  work,
  onChange,
  onClose,
}: {
  work: Work;
  onChange: (token: string | null) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [token, setToken] = useState(work.share_token);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 打开时生成一次链接，已有就不再请求
  useEffect(() => {
    if (token) return;
    shareWork(work.id)
      .then((r) => {
        setToken(r.token);
        onChange(r.token);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const url = token ? shareUrl(token) : '';

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制，粘贴到微信发给家人');
      return;
    } catch {
      // iOS Safari 异步回调里 clipboard API 可能受限，自动降级 textarea 复制
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        toast('链接已复制，粘贴到微信发给家人');
        return;
      }
    } catch {
      // ignore
    }
    toast('请长按上方链接手动复制', 'err');
  };

  const send = async () => {
    if (!url) return;
    if (inWechat) {
      location.href = `${url}?guide=1`;
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({
          title: `送你一张${work.kind_name}`,
          text: `${work.kind_name} · ${work.style_name}`,
          url,
        });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    await copy();
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await unshareWork(work.id);
      onChange(null);
      toast('已取消分享，原来的链接打不开了');
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  const sheet = (
    <div className={`dr-share-mask${shown ? ' on' : ''}`}>
      <button type="button" className="dr-share-backdrop" tabIndex={-1} aria-label="关闭" onClick={onClose} />
      <div className="dr-share-sheet" role="dialog" aria-modal="true" aria-label="分享作品">
        <span className="dr-share-grab" aria-hidden="true" />
        <div className="dr-share-head">
          <h2>分享给家人</h2>
          <button type="button" className="dr-share-x" onClick={onClose} aria-label="关闭">
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>
        <p className="dr-share-sub">拿到链接的人不用登录就能看这一件作品，看不到原照片和别的作品。</p>
        {error ? (
          <p className="pay-err" role="alert">
            {error}
          </p>
        ) : (
          <button type="button" className={`dr-share-url${url ? '' : ' wait'}`} onClick={copy} disabled={!url}>
            <span>{url || '正在生成分享链接…'}</span>
          </button>
        )}
        <div className="dr-share-btns">
          <Button block disabled={!url} onClick={send}>
            <MessageCircle size={18} />
            {inWechat ? '发给微信好友' : '发给好友'}
          </Button>
          <div className="dr-share-sub-btns">
            <Button kind="ghost" block disabled={!url} onClick={copy}>
              <Copy size={16} />
              复制链接
            </Button>
            {url && (
              <a className="r-btn ghost dr-share-open" href={url} target="_blank" rel="noreferrer">
                <ExternalLink size={16} />
                打开预览
              </a>
            )}
          </div>
        </div>
        {token && (
          <button type="button" className="dr-share-off" onClick={cancel} disabled={busy}>
            <Link2Off size={15} />
            取消分享
          </button>
        )}
      </div>
    </div>
  );

  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
