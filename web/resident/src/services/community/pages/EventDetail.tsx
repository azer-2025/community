// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import { cancelActivity, getActivity, signupActivity } from '../v5api';
import '../v5.css';
import '../sq-home.css';

const when = (at: string | null) => {
  if (!at) return '时间待定';
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}月${p(d.getDate())}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** 活动详情与报名（D-270）：照 sq.html 的全屏活动页：海报 + 基本信息 + 报名要求 + 底部报名条 */
export default function EventDetail() {
  const nav = useNavigate();
  const { id } = useParams();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [ev, reload, error] = useLoad(
    useCallback(() => getActivity(Number(id)), [id]),
    [id],
    true,
  );

  if (error)
    return (
      <div className="sqx detail">
        <div className="empty">没取到：{error}</div>
      </div>
    );
  if (!ev)
    return (
      <div className="sqx detail">
        <div className="empty">正在加载…</div>
      </div>
    );
  const notice = ev.kind === 'notice';
  const merchant = ev.source === 'merchant';
  const left = ev.capacity ? Math.max(0, ev.capacity - ev.joined) : null;
  const heat = ev.capacity ? Math.min(100, Math.round((ev.joined / ev.capacity) * 100)) : 0;

  return (
    <div className="sqx detail">
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">{notice ? '物业通知' : merchant ? '商家活动' : '活动详情与报名'}</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ↗
        </button>
      </div>

      <div className="event-hero">
        <div className="event-emoji">{notice ? '📢' : merchant ? '🏪' : '🎪'}</div>
        <div className="chips-row">
          {notice ? (
            <span className="pill white">物业通知</span>
          ) : merchant ? (
            <>
              <span className="pill white">商家活动</span>
              {ev.store_name && <span className="pill white">{ev.store_name}</span>}
              <span className="pill white">{ev.join_mode_name || '到店了解'}</span>
              <span className="pill white">{ev.fee_fen ? `¥${ev.fee_fen / 100}` : '免费'}</span>
            </>
          ) : (
            <>
              <span className="pill white">社区活动</span>
              <span className="pill white">免费参与</span>
              <span className="pill white">
                已报名 {ev.joined}/{ev.capacity || '不限'}
                {ev.ticket && (
                  <div className="ticket-box">
                    我的签到码 <b>{ev.ticket}</b>
                    {ev.checked_in ? '（已签到）' : '（现场报给管家）'}
                  </div>
                )}
              </span>
            </>
          )}
        </div>
        <h2>{ev.title}</h2>
      </div>
      <div className="detail-body">
        <div className="card-block">
          {!notice && (
            <>
              <div className="block-head">
                {merchant ? '商家活动信息' : '活动基本信息'}
                {!merchant && <span className="heat">热度 {heat}%</span>}
              </div>
              <p>时间 · {when(ev.starts_at)}</p>
              <p>地点 · {ev.place || '小区内'}</p>
              {merchant && (
                <>
                  <p>门店 · {ev.store_name || '商家门店'}</p>
                  <p>参与方式 · {ev.join_mode_name || '到店了解'}</p>
                  <p>费用 · {ev.fee_fen ? `¥${ev.fee_fen / 100}` : '免费'}</p>
                  {ev.cancel_rule && <p>取消规则 · {ev.cancel_rule}</p>}
                  <p>报名 / 预约 / 领券请到门店了解</p>
                </>
              )}
            </>
          )}
          <div className="block-head">{notice ? '通知内容' : '活动简介'}</div>
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ev.body || '暂无补充说明'}</p>
          {message && <p role="status">{message}</p>}
        </div>
      </div>
      {!notice && !merchant && (
        <div className="detail-bar">
          <div className="bar-price">
            <b>{ev.waitlisted ? '候补中' : ev.signed ? '已报名' : '免费参与'}</b>
            <small>{left === null ? '不限名额' : `剩余名额 ${left} 位`}</small>
          </div>
          <button
            type="button"
            className="bar-main wide"
            disabled={busy || ev.checked_in || (!ev.signed && ev.signup_open === false)}
            onClick={async () => {
              setBusy(true);
              try {
                if (ev.signed) {
                  await cancelActivity(ev.id);
                  setMessage(ev.waitlisted ? '已退出候补' : '已取消报名');
                } else {
                  const result = await signupActivity(ev.id, ev.full);
                  setMessage(result.waitlisted ? '已加入候补' : result.already ? '报名状态已更新' : '报名成功');
                }
              } catch (e) {
                setMessage(e instanceof Error ? e.message : String(e));
              } finally {
                reload();
                setBusy(false);
              }
            }}
          >
            {ev.waitlisted
              ? '退出候补'
              : ev.checked_in
                ? '已签到'
                : ev.signed
                  ? '取消报名'
                  : ev.signup_open === false
                    ? '报名已截止'
                    : ev.full
                      ? '排队候补'
                      : '立即报名'}
          </button>
        </div>
      )}
      {merchant && (
        <div className="detail-bar">
          <div className="bar-price">
            <b>{ev.store_name || '商家活动'}</b>
            <small>{ev.join_mode_name || '到店了解'}</small>
          </div>
          {ev.store_id && (
            <button type="button" className="bar-main wide" onClick={() => nav(`/s/shops/store/${ev.store_id}`)}>
              查看门店
            </button>
          )}
        </div>
      )}
    </div>
  );
}
