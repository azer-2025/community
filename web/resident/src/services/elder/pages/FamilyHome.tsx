import { ArrowRight, BellRing, HeartHandshake, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, tokenStore } from '../../../api/client';
import {
  Button,
  Empty,
  ErrorState,
  extractPilotInfo,
  NavBar,
  Pill,
  PilotNotice,
  Sk,
  Skeleton,
  useToast,
} from '../../../components';
import { type FamilyCheckin, getFamilyCheckins, sendCheckinReminder } from '../../bind/familyApi';
import { FAMILY_PATH, LOGIN_PATH } from '../../bind/flow';
import { useCareLoad } from '../useCareLoad';

const checkinTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'short',
});

function FamilyCheckinCard({ item, onRefresh }: { item: FamilyCheckin; onRefresh: () => void }) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function remind() {
    if (sending || sent) return;
    setSending(true);
    try {
      const reply = await sendCheckinReminder(item.id);
      if (reply.status === 'already_reported') {
        toast('家人今天已经报平安了');
        onRefresh();
      } else {
        setSent(true);
      }
    } catch (error) {
      toast(error instanceof ApiError ? error.message : '提醒未确认送达，请重试', 'err');
      if (error instanceof ApiError && (error.status === 404 || error.status === 401)) onRefresh();
    } finally {
      setSending(false);
    }
  }

  const latest = item.last_checkin_at ?? item.last_checkin_day;
  return (
    <article className="eg-care-card eg-checkin-card">
      <div className="eg-care-heading">
        <HeartHandshake size={22} aria-hidden="true" />
        <h3>{item.name}</h3>
      </div>
      <span>
        <Pill tone={item.reported_today ? 'green' : 'gray'}>
          {item.reported_today ? '今天已报平安' : '今天尚未报平安'}
        </Pill>
      </span>
      <p>
        {latest ? (
          <>
            最近一次报平安 ·{' '}
            <time dateTime={latest}>{item.last_checkin_at ? checkinTime.format(new Date(latest)) : latest}</time>
          </>
        ) : (
          '暂无报平安记录'
        )}
      </p>
      {!item.reported_today && (sent || item.reminder_status === 'sent') ? (
        <p role="status">今天已发送提醒</p>
      ) : item.reminder_status === 'available' ? (
        <Button kind="ghost" block loading={sending} onClick={() => void remind()}>
          <BellRing size={17} aria-hidden="true" />
          提醒报平安
        </Button>
      ) : null}
    </article>
  );
}

function FamilyCheckins() {
  const { data, error, errorObj, reload } = useCareLoad(getFamilyCheckins, 0, true);
  const pilot = extractPilotInfo(errorObj, data);
  return (
    <>
      <div className="eg-checkin-header">
        <h2>家人的报平安</h2>
        <Button kind="ghost" onClick={reload} disabled={!data && !error}>
          <RefreshCw size={16} aria-hidden="true" />
          刷新
        </Button>
      </div>
      {pilot ? (
        <PilotNotice info={pilot} onRetry={reload} />
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton>
          <div className="eg-care-card">
            <Sk w="42%" h={22} />
            <Sk w="64%" h={20} />
            <Sk w="84%" h={16} />
          </div>
        </Skeleton>
      ) : data.items.length > 0 ? (
        data.items.map((item) => <FamilyCheckinCard key={item.id} item={item} onRefresh={reload} />)
      ) : (
        <Empty>
          <b>暂无家人共享报平安</b>
          <p>请让家人在「我的家人」邀请您，并勾选共享报平安。</p>
        </Empty>
      )}
      <Link className="eg-care-link" to={FAMILY_PATH}>
        <HeartHandshake size={20} aria-hidden="true" /> 管理家人 <ArrowRight size={18} aria-hidden="true" />
      </Link>
    </>
  );
}

export default function FamilyHome() {
  return (
    <div className="r-page eg-page">
      <NavBar title="家庭守护" />
      <div className="r-scroll">
        <div className="eg-care">
          {tokenStore.get() ? (
            <FamilyCheckins />
          ) : (
            <div className="eg-care-card">
              <h2>登录后查看家人的报平安</h2>
              <Link className="r-btn primary block" to={LOGIN_PATH}>
                居民登录
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
