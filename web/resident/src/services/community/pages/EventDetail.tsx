// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import { type Activity, cancelActivity, listActivities, signupActivity } from '../v5api';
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
  const load = useCallback(() => listActivities(), []);
  const [events, reload, error] = useLoad<Activity[]>(load);
  const ev = (events || []).find((e) => String(e.id) === String(id));

  if (error)
    return (
      <div className="sqx detail">
        <div className="empty">没取到：{error}</div>
      </div>
    );
  if (!events)
    return (
      <div className="sqx detail">
        <div className="empty">正在加载…</div>
      </div>
    );
  if (!ev)
    return (
      <div className="sqx detail">
        <div className="empty">这场活动不在了</div>
      </div>
    );

  const left = ev.capacity ? Math.max(0, ev.capacity - ev.joined) : null;
  const heat = ev.capacity ? Math.min(100, Math.round((ev.joined / ev.capacity) * 100)) : 0;

  return (
    <div className="sqx detail">
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">活动详情与报名</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ↗
        </button>
      </div>

      <div className="event-hero">
        <div className="event-emoji">🎪</div>
        <div className="chips-row">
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
        </div>
        <h2>{ev.title}</h2>
        <div className="event-org">主办方：幸福里社区居委会</div>
      </div>

      <div className="detail-body">
        <div className="card-block">
          <div className="block-head">
            📋 活动基本信息 <span className="heat">热度 {heat}%</span>
          </div>
          <div className="kv">
            <span>🕒</span>
            <div>
              <small>活动时间</small>
              <b>{when(ev.starts_at)}</b>
            </div>
          </div>
          <div className="kv">
            <span>📍</span>
            <div>
              <small>活动地点</small>
              <b>{ev.place || '小区内'}</b>
            </div>
          </div>
          <div className="kv">
            <span>🏢</span>
            <div>
              <small>组织单位与咨询</small>
              <b>幸福里社区居委会 · 021-58901234（张社工）</b>
            </div>
          </div>
          <div className="kv">
            <span>📝</span>
            <div>
              <small>活动简介</small>
              <p>欢迎邻居们一起来参加，现场签到即可，名额有限先到先得。</p>
            </div>
          </div>
        </div>

        <div className="card-block">
          <div className="block-head">
            📌 活动报名要求与须知 <span>请仔细阅读</span>
          </div>
          {[
            '仅限本小区常住业主及家庭成员报名，每户最多可申请 1 个名额。',
            '参与物品须为干净卫生的合法闲置日用品、书籍或玩具，谢绝三无食品及易燃易爆物品。',
            '请自备水杯，活动结束后自觉清理座位周边垃圾。',
          ].map((t, i) => (
            <div className="rule" key={i}>
              <span>{i + 1}</span>
              <p>{t}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="detail-bar">
        <div className="bar-price">
          <b>免费参与</b>
          <small>{left === null ? '不限名额' : `剩余名额 ${left} 位`}</small>
        </div>
        <button
          type="button"
          className="bar-main wide"
          onClick={async () => {
            try {
              if (ev.signed) await cancelActivity(ev.id);
              else await signupActivity(ev.id);
              reload();
            } catch {
              reload();
            }
          }}
        >
          {ev.signed ? '取消报名' : ev.full ? '排队候补' : '立即报名'}
        </button>
      </div>
    </div>
  );
}
