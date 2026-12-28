import {
  Award,
  BadgeCheck,
  Bell,
  ChevronRight,
  ClipboardList,
  Globe,
  HeartHandshake,
  Image as ImageIcon,
  Lock,
  Package,
  Pill,
  QrCode,
  Settings,
  ShoppingBag,
  Smartphone,
  Type,
  Users,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { AppleChipGroup, IosSheet, IosSwitch } from '../components';
import { type AppLang, useAppLanguage } from '../i18n';
import { useBalance } from '../points/balance';
import { getInbox } from '../services/inbox/api';
import { demoApi, LIFE_ACTIVE } from './api';
import { useHome } from './DemoApp';
import { useToast } from './ui';
import './mine-profile.css';

const PORTRAIT_URL = 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=800&q=85';

function ProfileRow({
  icon,
  title,
  value,
  dot,
  right,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  value?: string;
  dot?: boolean;
  right?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="mp-row" onClick={onClick}>
      <span className="mp-row-ico" aria-hidden="true">
        {icon}
      </span>
      <span className="mp-row-title">{title}</span>
      {dot && <span className="mp-row-dot" aria-hidden="true" />}
      {value && <span className="mp-row-val">{value}</span>}
      {right ?? <ChevronRight size={17} strokeWidth={2} className="mp-row-chev" aria-hidden="true" />}
    </button>
  );
}

/** 1:1 复刻视频的苹果风个人中心：居中圆头像 ↔ 滚动收起进顶栏 ↔ 点击/下拉全幅展开 + 极简分组列表 */
export default function MineProfile() {
  const { home, big, setBig, openSettings } = useHome();
  const { lang, setLang } = useAppLanguage();
  const nav = useNavigate();
  const balance = useBalance();
  const toast = useToast();
  const [orders, setOrders] = useState<number | null>(null);
  const [ordersError, setOrdersError] = useState('');
  const [unread, setUnread] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [qrOpen, setQrOpen] = useState(false);
  const pullStartY = useRef<number | null>(null);

  useEffect(() => {
    demoApi.lifeOrders().then(
      (r) => setOrders(r.items.filter((o) => LIFE_ACTIVE.has(o.status)).length),
      (e: unknown) => setOrdersError(e instanceof ApiError ? e.message : String(e)),
    );
    const refreshInbox = () => {
      getInbox()
        .then((r) => setUnread(r.unread))
        .catch(() => setUnread(0));
    };
    refreshInbox();
    window.addEventListener('focus', refreshInbox);
    return () => window.removeEventListener('focus', refreshInbox);
  }, []);

  const scrolled = !expanded && scrollTop > 76;
  const collapseProgress = expanded ? 0 : Math.min(1, Math.max(0, scrollTop / 88));

  return (
    <div className="dm-page dm-tabpage mp-page">
      {/* 顶部悬浮液态玻璃操作栏（左二维码圆钮 + 中滚动标题 + 右编辑胶囊） */}
      <header className={`mp-topbar${scrolled ? ' is-scrolled' : ''}${expanded ? ' is-expanded' : ''}`}>
        <div className="mp-top-l">
          <button type="button" className="mp-glass-circle" aria-label="我的住户码" onClick={() => setQrOpen(true)}>
            <QrCode size={18} strokeWidth={2} />
          </button>
        </div>
        <h2 className="mp-top-title">{home?.name ?? '我的'}</h2>
        <div className="mp-top-r">
          <button type="button" className="mp-glass-pill" onClick={openSettings}>
            编辑
          </button>
        </div>
      </header>

      <div
        className="mp-scroll"
        onScroll={(e) => {
          const y = e.currentTarget.scrollTop;
          setScrollTop(y);
          if (expanded && y > 36) setExpanded(false);
        }}
        onTouchStart={(e) => {
          if (e.currentTarget.scrollTop <= 0) pullStartY.current = e.touches[0].clientY;
          else pullStartY.current = null;
        }}
        onTouchMove={(e) => {
          if (pullStartY.current === null) return;
          const dy = e.touches[0].clientY - pullStartY.current;
          if (!expanded && dy > 44) {
            setExpanded(true);
            pullStartY.current = null;
          } else if (expanded && dy < -36) {
            setExpanded(false);
            pullStartY.current = null;
          }
        }}
        onTouchEnd={() => {
          pullStartY.current = null;
        }}
      >
        {/* 动态变形 Hero 头像区 */}
        <section className={`mp-hero${expanded ? ' is-expanded' : ''}`}>
          <button
            type="button"
            className="mp-avatar-btn"
            aria-label={expanded ? '收起头像' : '展开大图头像'}
            onClick={() => setExpanded((v) => !v)}
            style={
              !expanded && collapseProgress > 0
                ? {
                    transform: `scale(${1 - collapseProgress * 0.42}) translateY(${-collapseProgress * 18}px)`,
                    opacity: Math.max(0, 1 - collapseProgress * 1.15),
                  }
                : undefined
            }
          >
            <img src={PORTRAIT_URL} alt={home?.name ?? '住户头像'} />
            <span className="mp-avatar-fade" aria-hidden="true" />
          </button>

          <div
            className="mp-hero-meta"
            style={
              !expanded && collapseProgress > 0.65
                ? { opacity: Math.max(0, 1 - (collapseProgress - 0.65) * 3) }
                : undefined
            }
          >
            {home ? (
              <>
                <h1 className="mp-hero-name">{home.name}</h1>
                <p className="mp-hero-sub">
                  <span>{home.house}</span>
                  <BadgeCheck size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>已认证住户</span>
                </p>
              </>
            ) : (
              <>
                <i className="sk" style={{ width: 92, height: 24, borderRadius: 8 }} />
                <i className="sk" style={{ width: 156, height: 14, marginTop: 8, borderRadius: 6 }} />
              </>
            )}
          </div>
        </section>

        {ordersError && <div className="dm-banner dm-me-err">服务订单没读出来：{ordersError}</div>}

        {/* 1:1 苹果极简分组列表 */}
        <div className="mp-list-wrap">
          <div className="mp-group">
            <ProfileRow
              icon={<ClipboardList size={17} strokeWidth={2} />}
              title="我的工单"
              value={home && home.open_tickets > 0 ? `${home.open_tickets} 件在办` : undefined}
              dot={Boolean(home && home.open_tickets > 0)}
              onClick={() => nav('/demo/tickets')}
            />
            <ProfileRow
              icon={<ShoppingBag size={17} strokeWidth={2} />}
              title="服务订单"
              value={orders ? `${orders} 单进行中` : undefined}
              onClick={() => nav('/s/life/orders')}
            />
            <ProfileRow
              icon={<Package size={17} strokeWidth={2} />}
              title="待取快递"
              value={home && home.parcels.length > 0 ? `${home.parcels.length} 件` : undefined}
              onClick={() => nav('/demo/parcels')}
            />
            <ProfileRow
              icon={<ImageIcon size={17} strokeWidth={2} />}
              title="家庭照片"
              value={home ? `${home.album.photos} 张` : undefined}
              onClick={() => nav('/s/album/')}
            />
          </div>

          <div className="mp-group">
            <ProfileRow
              icon={<Bell size={17} strokeWidth={2} />}
              title="消息通知"
              value={unread && unread > 0 ? `${unread} 条未读` : undefined}
              dot={Boolean(unread && unread > 0)}
              onClick={() => nav('/demo/inbox/')}
            />
            <ProfileRow
              icon={<Users size={17} strokeWidth={2} />}
              title="我的家人"
              onClick={() => nav('/demo/account/family')}
            />
            <ProfileRow
              icon={<HeartHandshake size={17} strokeWidth={2} />}
              title="家庭守护"
              onClick={() => nav('/demo/elder/family')}
            />
            <ProfileRow icon={<Lock size={17} strokeWidth={2} />} title="家庭私档" onClick={() => nav('/s/vault/')} />
            <ProfileRow
              icon={<Pill size={17} strokeWidth={2} />}
              title="用药提醒"
              onClick={() => nav('/s/medication/')}
            />
          </div>

          <div className="mp-group">
            <ProfileRow
              icon={<Award size={17} strokeWidth={2} />}
              title="积分与会员"
              value={balance === null ? '查看余额' : balance.toLocaleString('zh-CN') + ' 分'}
              onClick={() => nav('/points')}
            />
            <ProfileRow
              icon={<Smartphone size={17} strokeWidth={2} />}
              title="切换账号"
              onClick={() => nav('/demo/account/login?next=%2Fdemo%2Fmine')}
            />
            <div className="mp-row mp-row-switch" onClick={() => setBig(!big)} role="presentation">
              <span className="mp-row-ico" aria-hidden="true">
                <Type size={17} strokeWidth={2} />
              </span>
              <span className="mp-row-title">大字模式</span>
              <span onClick={(e) => e.stopPropagation()} role="presentation">
                <IosSwitch checked={big} onChange={setBig} ariaLabel="大字模式" />
              </span>
            </div>
            <div className="mp-row mp-row-switch">
              <span className="mp-row-ico" aria-hidden="true">
                <Globe size={17} strokeWidth={2} />
              </span>
              <span className="mp-row-title">语言</span>
              <div data-i18n-skip>
                <AppleChipGroup<AppLang>
                  variant="track"
                  ariaLabel="选择语言 / Language"
                  value={lang}
                  onChange={(next) => {
                    void setLang(next);
                  }}
                  options={[
                    { value: 'zh-CN', label: '中文' },
                    { value: 'en-US', label: 'English' },
                  ]}
                />
              </div>
            </div>
            <ProfileRow icon={<Settings size={17} strokeWidth={2} />} title="设置与反馈" onClick={openSettings} />
          </div>
        </div>
      </div>

      {/* 我的住户码弹窗 */}
      {qrOpen && (
        <IosSheet
          title="我的住户通行码"
          subtitle={home ? `${home.house} · 已认证` : '汉阳澍社区'}
          onClose={() => setQrOpen(false)}
        >
          <div className="mp-qr-body">
            <div className="mp-qr-box" aria-hidden="true">
              <QrCode size={112} strokeWidth={1.5} />
            </div>
            <b>{home?.name ?? '社区住户'}</b>
            <small>{home?.house ?? '汉阳澍数字社区'} · 门禁与驿站取件通用</small>
          </div>
        </IosSheet>
      )}
    </div>
  );
}
