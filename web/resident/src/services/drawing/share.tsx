import { Copy, Link2Off, MessageCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, useToast } from '../../components';
import { inWechat } from '../../shell/wechat';
import '../../pay/pay.css';
import { shareUrl, shareWork, unshareWork, type Work } from './api';

/**
 * 分享（B3-33）：生成一个不用登录就能打开的链接，只看得到这一件作品。
 * - 微信里：网页不能直接调起「发给朋友」（要公众号 JS-SDK 签名，一期没有），所以跳到分享页，页面上指引点右上角「···」转发；
 * - 其他浏览器：系统分享面板（navigator.share），没有就复制链接。
 * 可以随时取消分享，原链接就打不开了。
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
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制，粘贴到微信发给家人');
    } catch {
      toast('没复制上，长按上面的链接手动复制', 'err');
    }
  };

  const send = async () => {
    if (inWechat) {
      location.href = `${url}?guide=1`;
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: `送你一张${work.kind_name}`, url });
      } catch {
        // 用户在系统面板里点了取消，不算出错
      }
      return;
    }
    copy();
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

  return (
    <div className={`pay-mask${shown ? ' on' : ''}`}>
      <button type="button" className="pay-backdrop" tabIndex={-1} aria-label="关闭" onClick={onClose} />
      <div className="pay-sheet dr-share" role="dialog" aria-modal="true" aria-label="分享作品">
        <button className="pay-x" onClick={onClose} aria-label="关闭">
          <X size={20} />
        </button>
        <h2>分享给家人</h2>
        <p className="dr-share-sub">拿到链接的人不用登录就能看这一件作品，看不到原照片和别的作品。</p>
        {error ? (
          <p className="pay-err" role="alert">
            {error}
          </p>
        ) : (
          <p className={`dr-share-url${url ? '' : ' wait'}`}>{url || '正在生成链接…'}</p>
        )}
        <div className="dr-share-btns">
          <Button block disabled={!url} onClick={send}>
            <MessageCircle size={18} />
            {inWechat ? '发给微信好友' : '发给好友'}
          </Button>
          <Button kind="ghost" block disabled={!url} onClick={copy}>
            <Copy size={18} />
            复制链接
          </Button>
        </div>
        {token && (
          <button className="dr-share-off" onClick={cancel} disabled={busy}>
            <Link2Off size={15} />
            取消分享
          </button>
        )}
      </div>
    </div>
  );
}
