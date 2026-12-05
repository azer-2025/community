import { Check, Copy, Link2, UserMinus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, clearSensitiveCache, tokenStore } from '../../../api/client';
import {
  ApGroup,
  ApRow,
  Button,
  Emoji,
  ErrorState,
  extractPilotInfo,
  IosSheet,
  IosSwitch,
  NavBar,
  Pill,
  PilotNotice,
  Sk,
  Skeleton,
  useToast,
} from '../../../components';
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

function FamilyCardSkeleton() {
  return (
    <Skeleton>
      <div className="bd-card bd-family-card">
        <Sk w="48%" h={24} r={8} />
        <Sk w="88%" h={16} r={6} />
        <Sk w="64%" h={16} r={6} />
        <Sk w="100%" h={48} r={24} />
      </div>
    </Skeleton>
  );
}

function FamilyPageSkeleton() {
  return (
    <Skeleton>
      <div className="bd-card bd-family-card">
        <Sk w={120} h={22} r={6} />
        <Sk w={210} h={15} r={5} />
      </div>
      <div className="bd-card bd-family-card" style={{ marginTop: 14 }}>
        <Sk w={128} h={20} r={6} />
        <Sk w="92%" h={16} r={5} />
        <Sk w="100%" h={50} r={16} />
        <Sk w="100%" h={48} r={24} />
      </div>
    </Skeleton>
  );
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
  const toast = useToast();
  const [params] = useSearchParams();
  const query = familyQuery(params.get('invite'));
  const inviteId = query ? (params.get('invite') ?? '') : '';
  const checkinId = familyQuery(params.get('checkin')) ? (params.get('checkin') ?? '') : '';
  const loginQuery = query || `?next=${encodeURIComponent(FAMILY_PATH + (checkinId ? `?checkin=${checkinId}` : ''))}`;
  const [revision, setRevision] = useState(0);
  const [phone, setPhone] = useState('');
  const [shareCheckin, setShareCheckin] = useState(false);
  const [shareLink, setShareLink] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [confirming, setConfirming] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signedIn = !!tokenStore.get();
  const loaded = useFamilyPage(inviteId, checkinId, revision, signedIn);

  if (!signedIn) return <Navigate to={`${LOGIN_PATH}${loginQuery}`} replace />;

  const reload = () => setRevision((n) => n + 1);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      reload();
    } catch (err) {
      setError(errorText(err));
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(url: string, tag: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(tag);
      toast('邀请链接已复制，可发给家人');
    } catch {
      setShareLink(url);
      window.setTimeout(() => document.querySelector<HTMLInputElement>('#bd-family-link')?.select(), 30);
      toast('请长按输入框复制邀请链接');
    }
  }

  const unauthorized = loaded && 'error' in loaded && loaded.error instanceof ApiError && loaded.error.status === 401;
  if (unauthorized) {
    return (
      <div className="r-page bd-page">
        <NavBar title="我的家人" />
        <div className="r-scroll bd-scroll">
          <div className="bd-card bd-family-card">
            <h2>登录已失效</h2>
            <p>您的登录状态已过期或住户档案已变更，请重新核验登录。</p>
            <Link className="r-btn block" to={`${LOGIN_PATH}${loginQuery}`}>
              重新登录
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const pilot = extractPilotInfo(
    loaded && 'error' in loaded ? loaded.error : undefined,
    loaded && 'family' in loaded ? loaded.family : null,
  );

  const items = loaded && 'family' in loaded ? loaded.family.items : [];
  const incomingActive = items.filter((i) => i.state === 'active' && !i.outgoing);
  const outgoingActive = items.filter((i) => i.state === 'active' && i.outgoing);
  const pendingItems = items.filter((i) => i.state === 'pending');

  return (
    <div className="r-page bd-page">
      <NavBar title={inviteId ? '家人邀请' : checkinId ? '家人的报平安' : '我的家人'} />
      <div className="r-scroll bd-scroll">
        {!loaded && (inviteId || checkinId ? <FamilyCardSkeleton /> : <FamilyPageSkeleton />)}

        {pilot && <PilotNotice info={pilot} onRetry={reload} />}

        {!pilot && loaded && 'error' in loaded && (
          <div className="bd-card bd-family-card">
            <ErrorState message={errorText(loaded.error)} onRetry={reload} />
            <div className="bd-family-pills">
              {(inviteId || checkinId) && (
                <Link className="r-btn ghost" to={FAMILY_PATH}>
                  返回我的家人
                </Link>
              )}
              {inviteId && (
                <Link className="r-btn ghost" to={`${LOGIN_PATH}${query}`}>
                  切换受邀手机号登录
                </Link>
              )}
            </div>
          </div>
        )}

        {loaded && 'invite' in loaded && (
          <div className="bd-card bd-family-card">
            <div className="bd-family-row">
              <Emoji e="💌" size={24} tile={46} color="#ff2d55" />
              <Pill tone={loaded.invite.state === 'pending' ? 'orange' : 'green'}>
                {loaded.invite.state === 'pending' ? '待确认' : '已生效'}
              </Pill>
            </div>
            <h2>{loaded.invite.name}的家人邀请</h2>
            <p>
              {loaded.invite.share_checkin
                ? '确认后，您可以在家庭守护中查看对方最近一次报平安的时间。'
                : '确认后，双方可在「我的家人」建立实名亲属关联。'}
            </p>
            {loaded.invite.expires_at && loaded.invite.state === 'pending' && (
              <p className="bd-family-meta">邀请有效期至 {formatTime(loaded.invite.expires_at)}</p>
            )}
            {loaded.invite.state === 'pending' ? (
              <Button
                block
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await acceptInvite(inviteId);
                    toast('已确认成为家人');
                    navigate(FAMILY_PATH, { replace: true });
                  })
                }
              >
                确认成为家人
              </Button>
            ) : (
              <Link className="r-btn block" to={FAMILY_PATH}>
                已接受，查看我的家人
              </Link>
            )}
          </div>
        )}

        {loaded && 'checkin' in loaded && (
          <div className="bd-card bd-family-card">
            <div className="bd-family-row">
              <Emoji e="💚" size={22} tile={42} color="#34c759" />
              <Pill tone={loaded.checkin.last_checkin_at ? 'green' : 'gray'}>
                {loaded.checkin.last_checkin_at ? '已打卡' : '待打卡'}
              </Pill>
            </div>
            <h2>{loaded.checkin.name}</h2>
            <p>
              {loaded.checkin.last_checkin_at
                ? `最近一次报平安 · ${formatTime(loaded.checkin.last_checkin_at)}`
                : '暂无报平安记录'}
            </p>
            <div className="bd-family-pills">
              <Link className="r-btn" to={FAMILY_CARE_PATH}>
                进入家庭守护
              </Link>
              <Link className="r-btn ghost" to={FAMILY_PATH}>
                返回我的家人
              </Link>
            </div>
          </div>
        )}

        {!pilot && loaded && 'family' in loaded && (
          <>
            <ApGroup className="bd-edge-group">
              <ApRow emoji="🏡" color="#007aff" title={loaded.name} sub={`${loaded.address} · 已核验住户`} />
              <ApRow
                emoji="💗"
                color="#ff2d55"
                title="家庭守护"
                sub="查看长辈今日平安、分项照护授权与上门核实"
                arrow
                onClick={() => navigate(FAMILY_CARE_PATH)}
              />
            </ApGroup>

            <form
              className="bd-card bd-family-card bd-mt"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const item = await inviteFamily(phone, shareCheckin);
                  const url = invitationUrl(item.id);
                  setShareLink(url);
                  setCopiedId('');
                  setPhone('');
                  setShareCheckin(false);
                  toast('邀请链接已生成');
                });
              }}
            >
              <div className="bd-family-head">
                <Emoji e="👨‍👩‍👧" size={20} tile={36} color="#5856d6" />
                <div>
                  <h3>邀请跨户或同住家人</h3>
                  <p>输入家人手机号生成专属链接，对方登录确认后生效。</p>
                </div>
              </div>
              <label className="bd-row bd-family-input-row">
                <span className="bd-label">家人手机</span>
                <input
                  className="bd-input"
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  disabled={busy}
                  value={phone}
                  placeholder="请输入 11 位手机号"
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                />
              </label>
              {loaded.family.can_share_checkin && (
                <div className="bd-switch-box">
                  <IosSwitch
                    checked={shareCheckin}
                    disabled={busy}
                    onChange={setShareCheckin}
                    emoji="💚"
                    color="#34c759"
                    label="共享我的报平安状态"
                    sub="允许对方查看我最近一次报平安的时间"
                  />
                </div>
              )}
              <Button type="submit" block loading={busy} disabled={!/^1\d{10}$/.test(phone)}>
                生成邀请链接
              </Button>
              {shareLink && (
                <div className="bd-family-share">
                  <label htmlFor="bd-family-link">邀请链接（48 小时内单次有效）</label>
                  <input id="bd-family-link" readOnly value={shareLink} onFocus={(e) => e.target.select()} />
                  <Button kind="ghost" block onClick={() => void copyLink(shareLink, 'latest')}>
                    {copiedId === 'latest' ? <Check size={17} /> : <Copy size={17} />}
                    {copiedId === 'latest' ? '已复制邀请链接' : '复制邀请链接'}
                  </Button>
                </div>
              )}
            </form>

            {items.length === 0 && (
              <div className="bd-card bd-family-empty bd-mt">
                <Emoji e="🤝" size={26} tile={48} color="#007aff" />
                <b>还没有绑定跨户家人</b>
                <p>在上方输入父母或子女的手机号生成邀请链接，确认后即可在「家庭守护」互相关照。</p>
              </div>
            )}

            {incomingActive.length > 0 && (
              <section className="bd-family-list" aria-label="我守护的长辈与家人">
                <h3>我守护的长辈与家人（{incomingActive.length}）</h3>
                {incomingActive.map((item) => (
                  <article className="bd-card bd-family-card" key={item.id}>
                    <div className="bd-family-row">
                      <b>{item.name ?? item.phone}</b>
                      <Pill tone={item.share_checkin ? 'green' : 'gray'}>
                        {item.share_checkin ? '共享报平安' : '已生效'}
                      </Pill>
                    </div>
                    <p>{item.share_checkin ? '已获授权查看对方今日报平安状态' : '已建立实名家人关联'}</p>
                    <div className="bd-family-pills">
                      {item.share_checkin && (
                        <Link className="bd-pill-btn" to={`${FAMILY_PATH}?checkin=${item.id}`}>
                          查看报平安
                        </Link>
                      )}
                      <Link className="bd-pill-btn" to={FAMILY_CARE_PATH}>
                        去家庭守护
                      </Link>
                      <button
                        type="button"
                        className="bd-pill-btn danger"
                        disabled={busy}
                        onClick={() => setConfirming(item)}
                      >
                        解除关系
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            )}

            {outgoingActive.length > 0 && (
              <section className="bd-family-list" aria-label="守护我的家人">
                <h3>守护我的家人（{outgoingActive.length}）</h3>
                {outgoingActive.map((item) => (
                  <article className="bd-card bd-family-card" key={item.id}>
                    <div className="bd-family-row">
                      <b>{item.name ?? item.phone}</b>
                      <Pill tone="green">已生效</Pill>
                    </div>
                    <p>{item.share_checkin ? '对方可查看我最近一次报平安时间' : '已建立实名家人关联'}</p>
                    {item.share_checkin && (
                      <div className="bd-switch-box">
                        <IosSwitch
                          checked={item.allow_checkin_reminder}
                          disabled={busy}
                          onChange={(allowed) => {
                            void run(async () => {
                              await setReminderPermission(item.id, allowed);
                              toast(allowed ? '已允许对方提醒报平安' : '已关闭提醒报平安权限');
                            });
                          }}
                          emoji="🔔"
                          color="#ff9500"
                          label="允许未打卡提醒"
                          sub="允许对方在我未打卡时发消息提醒我报平安"
                        />
                      </div>
                    )}
                    <div className="bd-family-pills">
                      <button
                        type="button"
                        className="bd-pill-btn danger"
                        disabled={busy}
                        onClick={() => setConfirming(item)}
                      >
                        解除关系
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            )}

            {pendingItems.length > 0 && (
              <section className="bd-family-list" aria-label="待接受邀请">
                <h3>待接受邀请（{pendingItems.length}）</h3>
                {pendingItems.map((item) => {
                  const url = invitationUrl(item.id);
                  return (
                    <article className="bd-card bd-family-card" key={item.id}>
                      <div className="bd-family-row">
                        <b>{item.name ?? item.phone}</b>
                        <Pill tone="orange">待确认</Pill>
                      </div>
                      <p>
                        {item.outgoing ? '等待对方登录确认' : '对方邀请您成为家人'}
                        {item.expires_at ? ` · 有效期至 ${formatTime(item.expires_at)}` : ''}
                      </p>
                      <div className="bd-family-pills">
                        {item.outgoing ? (
                          <button type="button" className="bd-pill-btn" onClick={() => void copyLink(url, item.id)}>
                            <Link2 size={15} aria-hidden="true" />
                            {copiedId === item.id ? '已复制链接' : '复制邀请链接'}
                          </button>
                        ) : (
                          <Link className="bd-pill-btn primary" to={`${FAMILY_PATH}${familyQuery(item.id)}`}>
                            去确认邀请
                          </Link>
                        )}
                        <button
                          type="button"
                          className="bd-pill-btn danger"
                          disabled={busy}
                          onClick={() => setConfirming(item)}
                        >
                          撤回邀请
                        </button>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}

            <ApGroup className="bd-edge-group" title="账户与房屋">
              <ApRow
                emoji="➕"
                color="#34c759"
                title="再添一套房"
                sub="绑定同社区名下其他房产"
                arrow
                onClick={() => navigate('/demo/account/?mode=add')}
              />
              <ApRow
                emoji="🚪"
                color="#ff3b30"
                title="退出登录"
                danger
                onClick={() => {
                  tokenStore.clear();
                  navigate(LOGIN_PATH, { replace: true });
                }}
              />
            </ApGroup>
          </>
        )}

        {error && (
          <p className="bd-field-err bd-mt" role="alert">
            {error}
          </p>
        )}
      </div>

      {confirming && (
        <IosSheet
          title={confirming.state === 'pending' ? '撤回这条邀请？' : '解除家人关系？'}
          onClose={() => setConfirming(null)}
          busy={busy}
        >
          <p className="bd-confirm-desc">
            {confirming.state === 'pending'
              ? `撤回发给「${confirming.name ?? confirming.phone}」的邀请后，原邀请链接将立即失效。`
              : `与「${confirming.name ?? confirming.phone}」解除关系后，报平安查看、提醒及上门核实权限会立即停止。`}
          </p>
          <div className="bd-confirm-actions">
            <Button kind="ghost" block disabled={busy} onClick={() => setConfirming(null)}>
              先保留
            </Button>
            <Button
              kind="danger"
              block
              loading={busy}
              onClick={() => {
                const target = confirming;
                void run(async () => {
                  await revokeInvite(target.id);
                  clearSensitiveCache(false);
                  if (shareLink === invitationUrl(target.id)) setShareLink('');
                  setConfirming(null);
                  toast(target.state === 'pending' ? '邀请已撤回' : '已解除家人关系');
                });
              }}
            >
              <UserMinus size={17} aria-hidden="true" />
              {confirming.state === 'pending' ? '确认撤回' : '确认解除'}
            </Button>
          </div>
        </IosSheet>
      )}
    </div>
  );
}
