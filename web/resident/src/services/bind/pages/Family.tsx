import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, tokenStore } from '../../../api/client';
import { Button, Emoji, NavBar, Pill } from '../../../components';
import { FAMILY_CARE_PATH } from '../../elder/careApi';
import { getResident } from '../api';
import {
  acceptInvite,
  type FamilyData,
  getFamily,
  getSharedCheckin,
  type Invitation,
  inviteFamily,
  previewInvite,
  revokeInvite,
  setReminderPermission,
} from '../familyApi';
import { FAMILY_PATH, familyQuery, LOGIN_PATH } from '../flow';

const formatTime = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' }).format(
    new Date(value),
  );

function invitationUrl(id: string) {
  return new URL(`${import.meta.env.BASE_URL}${FAMILY_PATH.slice(1)}${familyQuery(id)}`, window.location.origin).href;
}

function errorText(error: unknown) {
  return error instanceof ApiError ? error.message : '操作没有完成，请稍后再试';
}

function useFamilyPage(invite: string, checkin: string, revision: number, signedIn: boolean) {
  const [loaded, setLoaded] = useState<
    | { key: string; family: FamilyData; name: string; address: string }
    | { key: string; invite: Invitation }
    | { key: string; checkin: Awaited<ReturnType<typeof getSharedCheckin>> }
    | { key: string; error: unknown }
    | null
  >(null);
  const key = `${invite}:${checkin}:${revision}`;
  useEffect(() => {
    if (!signedIn) return;
    let request: AbortController | undefined;
    function load() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setLoaded(null);
      const signal = controller.signal;
      async function read() {
        if (invite) return { key, invite: await previewInvite(invite, signal) };
        if (checkin) return { key, checkin: await getSharedCheckin(checkin, signal) };
        const [family, resident] = await Promise.all([getFamily(signal), getResident(signal)]);
        return { key, family, name: resident.name, address: resident.house.address };
      }
      void read().then(
        (data) => {
          if (!signal.aborted) setLoaded(data);
        },
        (error: unknown) => {
          if (!signal.aborted) setLoaded({ key, error });
        },
      );
    }
    function onShow() {
      if (document.visibilityState === 'visible') load();
    }
    load();
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      request?.abort();
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [invite, checkin, key, signedIn]);
  return loaded?.key === key ? loaded : null;
}

export default function Family() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const query = familyQuery(params.get('invite'));
  const inviteId = query ? (params.get('invite') ?? '') : '';
  const checkinId = familyQuery(params.get('checkin')) ? (params.get('checkin') ?? '') : '';
  const loginQuery = query || `?next=${encodeURIComponent(FAMILY_PATH + (checkinId ? `?checkin=${checkinId}` : ''))}`;
  const [revision, setRevision] = useState(0);
  const [phone, setPhone] = useState('');
  const [shareCheckin, setShareCheckin] = useState(false);
  const [shareLink, setShareLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signedIn = !!tokenStore.get();
  const loaded = useFamilyPage(inviteId, checkinId, revision, signedIn);

  if (!signedIn) return <Navigate to={`${LOGIN_PATH}${loginQuery}`} replace />;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setRevision((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
      setRevision((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
    } catch {
      document.querySelector<HTMLInputElement>('#bd-family-link')?.select();
    }
  }

  const unauthorized = loaded && 'error' in loaded && loaded.error instanceof ApiError && loaded.error.status === 401;
  if (unauthorized) {
    return (
      <div className="r-page bd-page">
        <NavBar title="我的家人" />
        <div className="r-scroll bd-scroll">
          <p className="bd-family-note">登录已失效，请重新登录。</p>
          <Link className="bd-account-link" to={`${LOGIN_PATH}${loginQuery}`}>
            居民登录
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="r-page bd-page">
      <NavBar title={inviteId ? '家人邀请' : checkinId ? '家人的报平安' : '我的家人'} />
      <div className="r-scroll bd-scroll">
        {!loaded && (
          <p className="bd-family-note" role="status">
            正在核验居民身份与家人关系…
          </p>
        )}
        {loaded && 'error' in loaded && (
          <div className="bd-card bd-family-card">
            <p role="alert">{errorText(loaded.error)}</p>
            <div className="bd-family-links">
              <Link to={FAMILY_PATH}>返回我的家人</Link>
              {inviteId && <Link to={`${LOGIN_PATH}${query}`}>用受邀手机号登录</Link>}
            </div>
          </div>
        )}
        {loaded && 'invite' in loaded && (
          <div className="bd-card bd-family-card">
            <h2>{loaded.invite.name}的邀请</h2>
            <p>
              {loaded.invite.share_checkin
                ? '接受后，您可以查看对方最近一次报平安的时间。'
                : '接受后，双方可在「我的家人」查看这段关系。'}
            </p>
            {loaded.invite.state === 'pending' ? (
              <Button
                block
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await acceptInvite(inviteId);
                    navigate(FAMILY_PATH, { replace: true });
                  })
                }
              >
                确认成为家人
              </Button>
            ) : (
              <Link to={FAMILY_PATH}>已接受，查看我的家人</Link>
            )}
          </div>
        )}
        {loaded && 'checkin' in loaded && (
          <div className="bd-card bd-family-card">
            <h2>{loaded.checkin.name}</h2>
            <p>
              {loaded.checkin.last_checkin_at
                ? `最近一次报平安 · ${formatTime(loaded.checkin.last_checkin_at)}`
                : '暂无报平安记录'}
            </p>
            <Link to={FAMILY_PATH}>返回我的家人</Link>
          </div>
        )}
        {loaded && 'family' in loaded && (
          <>
            <header className="bd-hero">
              <Emoji e="👨‍👩‍👧" size={28} tile={52} color="#3370ff" />
              <h2>{loaded.name}</h2>
              <p>{loaded.address} · 已核验住户</p>
              <Link className="bd-account-link" to={FAMILY_CARE_PATH}>
                打开家庭守护
              </Link>
            </header>
            <form
              className="bd-card bd-family-card"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const item = await inviteFamily(phone, shareCheckin);
                  setShareLink(invitationUrl(item.id));
                  setCopied(false);
                  setPhone('');
                  setShareCheckin(false);
                });
              }}
            >
              <h3>邀请家人</h3>
              <p>填入家人在住户台账登记的手机号，把生成的链接发给对方。对方登录确认后才会建立关系。</p>
              <label className="bd-row">
                <span className="bd-label">家人手机号</span>
                <input
                  className="bd-input"
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  value={phone}
                  placeholder="11 位手机号"
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                />
              </label>
              {loaded.family.can_share_checkin && (
                <label className="bd-family-check">
                  <input type="checkbox" checked={shareCheckin} onChange={(e) => setShareCheckin(e.target.checked)} />
                  允许对方查看我最近一次报平安的时间
                </label>
              )}
              <Button type="submit" block loading={busy} disabled={!/^1\d{10}$/.test(phone)}>
                生成邀请链接
              </Button>
              {shareLink && (
                <div className="bd-family-share">
                  <label htmlFor="bd-family-link">邀请链接</label>
                  <input id="bd-family-link" readOnly value={shareLink} onFocus={(e) => e.target.select()} />
                  <Button kind="ghost" onClick={() => void copy()}>
                    {copied ? '已复制' : '复制邀请链接'}
                  </Button>
                </div>
              )}
            </form>
            <section className="bd-family-list">
              <h3>家人和邀请</h3>
              {loaded.family.items.length === 0 && <p className="bd-family-note">还没有家人或待确认邀请。</p>}
              {loaded.family.items.map((item) => (
                <article className="bd-card bd-family-card" key={item.id}>
                  <div className="bd-family-row">
                    <b>{item.name ?? item.phone}</b>
                    <Pill tone={item.state === 'active' ? 'blue' : undefined}>
                      {item.state === 'active' ? '已绑定' : '待确认'}
                    </Pill>
                  </div>
                  <p>
                    {item.state === 'pending' && item.expires_at
                      ? `邀请有效期至 ${formatTime(item.expires_at)}`
                      : item.share_checkin
                        ? item.outgoing
                          ? '对方可查看我的报平安时间'
                          : '可查看对方的报平安时间'
                        : '已确认家人关系'}
                  </p>
                  {item.outgoing && item.state === 'active' && item.share_checkin && (
                    <label className="bd-family-check">
                      <input
                        type="checkbox"
                        checked={item.allow_checkin_reminder}
                        disabled={busy}
                        onChange={(e) => {
                          const allowed = e.target.checked;
                          void run(async () => {
                            await setReminderPermission(item.id, allowed);
                          });
                        }}
                      />
                      允许对方提醒我报平安
                    </label>
                  )}
                  <div className="bd-family-links">
                    {!item.outgoing && item.share_checkin && (
                      <Link to={`${FAMILY_PATH}?checkin=${item.id}`}>查看报平安</Link>
                    )}
                    {item.state === 'pending' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShareLink(invitationUrl(item.id));
                          setCopied(false);
                          document.getElementById('bd-family-link')?.scrollIntoView();
                        }}
                      >
                        查看邀请链接
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const message =
                          item.state === 'pending' ? '撤回这条邀请？' : '解除这段家人关系？共享内容会立即停止。';
                        if (!window.confirm(message)) return;
                        void run(async () => {
                          await revokeInvite(item.id);
                          if (shareLink === invitationUrl(item.id)) setShareLink('');
                        });
                      }}
                    >
                      {item.state === 'pending' ? '撤回邀请' : '解除关系'}
                    </button>
                  </div>
                </article>
              ))}
            </section>
            <div className="bd-family-links bd-family-account">
              <Link to="/demo/account/?mode=add">再添一套房</Link>
              <button
                type="button"
                onClick={() => {
                  tokenStore.clear();
                  navigate(LOGIN_PATH, { replace: true });
                }}
              >
                退出登录
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="bd-field-err" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
