import {
  AlertTriangle,
  CalendarClock,
  CalendarPlus,
  Copy,
  MapPin,
  Megaphone,
  Pin,
  ReceiptText,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { askButler, sendToFamilyPlan } from '../../../lib/link-bus';
import { getNotice } from '../api';
import { NoticesGlassMenu, NoticesHeader, type NoticesMenuItem, SegmentedMeter } from '../NoticesUi';
import { isAlertNotice, readPinnedIds, writePinnedIds } from '../notices-pin';
import { spanText, whenText } from '../parts';
import '../notices.css';

const REPAIR_NOTICE_RE = /停水|停电|电梯|检修|维修|管道|暖气|漏水|门禁|施工/;
const BILL_NOTICE_RE = /缴费|物业费|水费|电费|燃气|停车费|催缴|账单/;

/** 公告/活动详情：对齐生活记账 Split request 居中大图标风格，支持钉选与一键加入家庭规划。 */
export default function NoticeDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [n, reload, error] = useLoad(() => getNotice(id), [id], true);
  const [userPins, setUserPins] = useState<number[]>(readPinnedIds);

  const activity = n?.kind === 'activity';
  const alertLevel = n ? isAlertNotice(n) : null;
  const userPinned = n ? userPins.includes(n.id) : false;
  const noticeText = n ? `${n.title} ${n.summary || ''} ${n.body || ''}` : '';
  const isRepairNotice = REPAIR_NOTICE_RE.test(noticeText);
  const isBillNotice = BILL_NOTICE_RE.test(noticeText);

  const togglePin = () => {
    if (!n) return;
    setUserPins((prev) => {
      const next = prev.includes(n.id) ? prev.filter((x) => x !== n.id) : [n.id, ...prev];
      writePinnedIds(next);
      return next;
    });
    toast(userPinned ? '已取消钉选' : '已钉选到公告顶部');
  };

  const addToFamilyPlan = () => {
    if (!n) return;
    const day = n.start_at ? n.start_at.slice(0, 10) : new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    sendToFamilyPlan(navigate, {
      title: n.title,
      planOn: day,
      content: (n.summary || n.body || '请留意物业公告具体安排。').slice(0, 200),
      source: { kind: 'link', label: '物业公告', to: `/s/gov/notices/${n.id}` },
    });
  };

  const copySummary = async () => {
    if (!n) return;
    try {
      await navigator.clipboard.writeText(`${n.title}\n${n.summary || n.body || ''}`.trim());
      toast('已复制公告内容');
    } catch {
      toast('复制失败', 'err');
    }
  };

  const menuItems: NoticesMenuItem[] = n
    ? [
        {
          key: 'ai',
          label: '问 AI 管家解读',
          icon: <Sparkles size={16} />,
          onClick: () =>
            askButler(navigate, {
              prompt: `帮我用大白话总结一下这条物业公告，并告诉我家里需要提前准备什么：\n标题：${n.title}\n内容：${(n.summary || n.body || '').slice(0, 260)}`,
              source: { kind: 'link', label: '物业公告', to: `/s/gov/notices/${n.id}` },
            }),
        },
        {
          key: 'pin',
          label: userPinned ? '取消钉选' : '钉选到顶部',
          icon: <Pin size={16} />,
          active: userPinned,
          onClick: togglePin,
        },
        {
          key: 'plan',
          label: '加入家庭规划',
          icon: <CalendarPlus size={16} />,
          onClick: addToFamilyPlan,
        },
        ...(isRepairNotice
          ? [
              {
                key: 'repair',
                label: '去报事报修',
                icon: <Wrench size={16} />,
                onClick: () => navigate('/demo/tickets'),
              },
            ]
          : []),
        ...(isBillNotice
          ? [
              {
                key: 'bills',
                label: '去生活缴费',
                icon: <ReceiptText size={16} />,
                onClick: () => navigate('/s/bills/'),
              },
            ]
          : []),
        {
          key: 'copy',
          label: '复制内容',
          icon: <Copy size={16} />,
          dividerBefore: true,
          onClick: () => {
            void copySummary();
          },
        },
      ]
    : [];

  const HeroIcon = activity ? CalendarClock : alertLevel ? AlertTriangle : Megaphone;
  const heroTone = activity
    ? 'is-blue'
    : alertLevel === 'urgent'
      ? 'is-red'
      : n?.pinned || alertLevel
        ? 'is-orange'
        : 'is-gray';

  return (
    <div className="r-page gn-page">
      <NoticesHeader
        title={activity ? '社区活动' : '物业公告'}
        leftIcon="close"
        right={<NoticesGlassMenu items={menuItems} ariaLabel="公告更多操作" />}
      />
      <div className="r-scroll gn-detail-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !n ? (
          <Skeleton className="gn-detail-sk">
            <Sk w={72} h={72} r={999} style={{ margin: '18px auto 12px' }} />
            <Sk w={180} h={24} style={{ margin: '0 auto 8px' }} />
            <Sk w={120} h={14} style={{ margin: '0 auto 24px' }} />
            <div className="gn-kv-card">
              <SkText widths={['80%', '60%', '90%']} size={15} gap={12} />
            </div>
          </Skeleton>
        ) : (
          <article className="gn-detail-in">
            <section className="gn-detail-hero">
              <div className="gn-detail-av">
                <span className={`gn-detail-circle ${heroTone}`} aria-hidden="true">
                  <HeroIcon size={30} strokeWidth={2} />
                </span>
                {(n.pinned || userPinned) && (
                  <span className="gn-detail-badge" aria-hidden="true">
                    <Pin size={12} strokeWidth={2.5} fill="currentColor" />
                  </span>
                )}
              </div>
              <p className={`gn-detail-kicker ${heroTone}`}>
                {n.pinned
                  ? '物业置顶'
                  : userPinned
                    ? '已钉选'
                    : activity
                      ? '社区活动'
                      : alertLevel === 'urgent'
                        ? '重要提醒'
                        : '社区公告'}
                {n.new ? ' · 新' : ''}
              </p>
              <h1>{n.title}</h1>
              <small>{whenText(n.created_at)} 发布</small>
            </section>

            {activity && (
              <dl className="gn-kv-card">
                {n.start_at && (
                  <div className="gn-kv-row">
                    <dt>
                      <CalendarClock size={15} aria-hidden /> 时间
                    </dt>
                    <dd>
                      {whenText(n.start_at)}
                      {n.end_at ? ` · ${spanText(n.start_at, n.end_at)}` : ''}
                    </dd>
                  </div>
                )}
                {n.place && (
                  <div className="gn-kv-row">
                    <dt>
                      <MapPin size={15} aria-hidden /> 地点
                    </dt>
                    <dd>{n.place}</dd>
                  </div>
                )}
                <div className="gn-kv-row">
                  <dt>
                    <Users size={15} aria-hidden /> 名额
                  </dt>
                  <dd>
                    {n.capacity ? `已报 ${n.signup_count} / ${n.capacity} 人` : `不限人数 · 已报 ${n.signup_count} 人`}
                  </dd>
                </div>
                {n.capacity > 0 && (
                  <div className="gn-kv-meter">
                    <SegmentedMeter value={n.signup_count} max={n.capacity} segments={5} />
                  </div>
                )}
              </dl>
            )}

            <section className="gn-article-card" aria-label="公告正文">
              <p>{n.body || n.summary || '（没有正文）'}</p>
            </section>

            {activity && (
              <p className="gn-detail-note">线上报名还在准备中，想参加可以直接到现场，或联系物业服务中心。</p>
            )}

            <div className="gn-detail-btns">
              {isRepairNotice && (
                <button type="button" className="gn-btn-ghost" onClick={() => navigate('/demo/tickets')}>
                  <Wrench size={16} strokeWidth={2.2} aria-hidden="true" />
                  去报事报修
                </button>
              )}
              {isBillNotice && (
                <button type="button" className="gn-btn-ghost" onClick={() => navigate('/s/bills/')}>
                  <ReceiptText size={16} strokeWidth={2.2} aria-hidden="true" />
                  去生活缴费
                </button>
              )}
              <button type="button" className="gn-btn-ghost" onClick={togglePin}>
                <Pin size={16} strokeWidth={2.2} fill={userPinned ? 'currentColor' : 'none'} aria-hidden="true" />
                {userPinned ? '已钉选（点击取消）' : '钉选到公告顶部'}
              </button>
              <button type="button" className="gn-btn-black" onClick={addToFamilyPlan}>
                <CalendarPlus size={16} strokeWidth={2.2} aria-hidden="true" />
                加入家庭规划
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
