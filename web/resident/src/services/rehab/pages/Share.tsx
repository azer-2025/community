import { Copy, Send } from 'lucide-react';
import { useState } from 'react';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { createShare, getShares, revokeShare, type ShareLink, timeText } from '../api';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 给康复师看：生成一段能直接转发的文字摘要和一个只读链接（几天内有效，可以随时收回）。 */
export default function Share() {
  const toast = useToast();
  const [list, reload, error] = useLoad(getShares, []);
  const [made, setMade] = useState<(ShareLink & { summary: string; days: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const full = (link: string) => `${window.location.origin}${link}`;

  const make = () => {
    setBusy(true);
    createShare().then(
      (r) => {
        setBusy(false);
        setMade(r);
        reload();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const copyIt = async (text: string, what: string) => {
    if (await copy(text)) toast(`${what}复制好了，去微信里粘贴发给康复师`);
    else toast('没复制上，请长按文字手动复制', 'err');
  };
  const revoke = (id: number) => {
    if (!window.confirm('收回后这个链接马上打不开，确定吗？')) return;
    revokeShare(id).then(
      () => {
        toast('收回了');
        if (made?.id === id) setMade(null);
        reload();
      },
      (e: Error) => toast(e.message, 'err'),
    );
  };

  return (
    <div className="r-page rh-page">
      <NavBar title="给康复师看" />
      <div className="r-scroll rh-scroll">
        <p className="rh-tip">
          生成一段训练记录摘要（方案、完成率、疼痛评分、各动作做了几次），可以直接复制发给康复师；也可以发链接，对方不用登录就能看。
        </p>
        {!made ? (
          <div className="rh-main-act">
            <Button block loading={busy} onClick={make}>
              <Send size={18} />
              生成摘要和链接
            </Button>
          </div>
        ) : (
          <>
            <section className="r-card rh-summary">
              <pre>{made.summary}</pre>
              <Button kind="ghost" block onClick={() => copyIt(made.summary, '摘要')}>
                <Copy size={16} />
                复制摘要
              </Button>
            </section>
            <section className="r-card rh-share-link">
              <p>
                <Emoji e="🔗" size={17} className="rh-share-ic" />
                <span>{full(made.link)}</span>
              </p>
              <small>
                {made.days} 天内有效，到 {timeText(made.expires_at)}
              </small>
              <Button kind="ghost" block onClick={() => copyIt(full(made.link), '链接')}>
                <Copy size={16} />
                复制链接
              </Button>
            </section>
          </>
        )}

        <h3 className="r-sec-title">还有效的链接</h3>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <SharesSkeleton />
        ) : list.length === 0 ? (
          <p className="rh-tip">现在没有能打开的链接。</p>
        ) : (
          <ul className="rh-shares">
            {list.map((s) => (
              <li key={s.id}>
                <div>
                  <b>到 {timeText(s.expires_at)} 前有效</b>
                  <small>{full(s.link)}</small>
                </div>
                <Button kind="ghost" onClick={() => revoke(s.id)}>
                  收回
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="rh-note">链接里只有训练记录，没有手机号和住址。不想让人看了随时收回。</p>
      </div>
    </div>
  );
}

/** 还有效的链接：白卡里一两行（有效期、链接地址一行，右边「收回」按钮） */
function SharesSkeleton() {
  return (
    <Skeleton>
      <ul className="rh-shares">
        <li>
          <div>
            <Sk w="52%" h={15} r={5} />
            <Sk w="88%" h={12} style={{ marginTop: 7 }} />
          </div>
          <Sk w={64} h={44} r={12} />
        </li>
      </ul>
    </Skeleton>
  );
}
