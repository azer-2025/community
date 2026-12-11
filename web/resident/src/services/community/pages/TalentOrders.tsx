// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import {
  acceptTalentOrder,
  cancelTalentOrder,
  declineTalentOrder,
  finishTalentOrder,
  myTalent,
  type Talent,
  type TalentOrder,
  talentOrders,
} from '../v5api';
import '../v5.css';
import '../sq-home.css';

const LABEL: Record<string, string> = {
  requested: '待接单',
  accepted: '已接单',
  done: '已完成',
  declined: '已拒绝',
  cancelled: '已取消',
};

const when = (s: string | null, e: string | null) => {
  if (!s) return '时间待定';
  const d = new Date(s);
  const p = (n: number) => String(n).padStart(2, '0');
  const start = `${p(d.getMonth() + 1)}月${p(d.getDate())}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
  const end = e ? new Date(e).toTimeString().slice(0, 5) : '';
  return end ? `${start}–${end}` : start;
};

/** 达人接单工作台（D-271）：待接单 / 进行中 / 已完成 / 我约的，照 sq.html 的卡片与动作 */
export default function TalentOrders() {
  const nav = useNavigate();
  const [tab, setTab] = useState<'incoming' | 'doing' | 'done' | 'mine'>('incoming');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => talentOrders(), []);
  const [data, reload, error] = useLoad(load);
  const loadTalent = useCallback(() => myTalent(), []);
  const [talent] = useLoad<Talent | null>(loadTalent);

  const groups = useMemo(() => {
    const t = data?.as_talent || [];
    return {
      incoming: t.filter((o) => o.status === 'requested'),
      doing: t.filter((o) => o.status === 'accepted'),
      done: t.filter((o) => o.status === 'done' || o.status === 'declined'),
      mine: data?.as_buyer || [],
    };
  }, [data]);

  async function act(id: number, fn: () => Promise<unknown>, text: string) {
    setMsg('');
    try {
      await fn();
      setMsg(text);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const list = groups[tab];

  return (
    <div className="sqx detail" style={{ paddingBottom: 80 }}>
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">我的约 · 接单</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/s/community')}>
          ⌂
        </button>
      </div>

      <div style={{ padding: '0 14px' }}>
        <div className="card-block" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="seller-avatar">达</span>
          <div style={{ flex: 1 }}>
            <div className="seller-name">
              {talent ? talent.skill_names.join(' / ') : '还未入驻'}
              {talent && <span className="pill mint">{talent.status_name}</span>}
            </div>
            <div className="seller-sub">
              {talent ? `服务 ${talent.service_count} 次 · 待接单 ${groups.incoming.length} 条` : '入驻后邻居才能约你'}
            </div>
          </div>
          {talent ? (
            <button type="button" className="outline-btn" onClick={() => nav('/s/community/talents/slots')}>
              我的档期
            </button>
          ) : (
            <button type="button" className="bar-main wide" onClick={() => nav('/s/community/talents/apply')}>
              申请入驻
            </button>
          )}
        </div>

        <div className="filters" style={{ margin: '0 0 10px' }}>
          {(
            [
              ['incoming', `待接单 ${groups.incoming.length}`],
              ['doing', `进行中 ${groups.doing.length}`],
              ['done', `已完成 ${groups.done.length}`],
              ['mine', `我约的 ${groups.mine.length}`],
            ] as const
          ).map(([k, label]) => (
            <div key={k} className={tab === k ? 'chip on' : 'chip'} onClick={() => setTab(k)}>
              {label}
            </div>
          ))}
        </div>

        {msg && <div className="empty">{msg}</div>}
        {error && <div className="empty">没取到：{error}</div>}
        {!data && !error && <div className="empty">正在加载…</div>}
        {data && list.length === 0 && (
          <div className="empty">{tab === 'incoming' ? '还没有人约你，先把档期排出来' : '这里还没有记录'}</div>
        )}

        {list.map((o: TalentOrder) => (
          <div className="card" key={o.id} style={{ margin: '0 0 10px' }}>
            <div className="thumb">
              <span className="badge-corner">约</span>
              <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>🛠️</span>
            </div>
            <div className="body">
              <div className="title">上门服务</div>
              <div className="desc">🕒 {when(o.slot_start, o.slot_end)}</div>
              {o.note && <div className="desc">📝 {o.note}</div>}
              <div className="tags">
                <span className={o.status === 'requested' ? 'tag t-mint' : 'tag'}>{LABEL[o.status] || o.status}</span>
              </div>
              <div className="bottom">
                <div>
                  <div className="price" style={{ fontSize: 15 }}>
                    {o.status === 'requested' ? '等你确认' : o.status === 'accepted' ? '待上门' : '—'}
                  </div>
                  <div className="poster">
                    <span className="avatar">邻</span>邻居预约
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {tab === 'incoming' && (
                    <>
                      <button
                        type="button"
                        className="chip on"
                        onClick={() => act(o.id, () => acceptTalentOrder(o.id), '已接单')}
                      >
                        接单
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => act(o.id, () => declineTalentOrder(o.id), '已拒绝')}
                      >
                        拒绝
                      </button>
                    </>
                  )}
                  {tab === 'doing' && (
                    <button
                      type="button"
                      className="chip on"
                      onClick={() => act(o.id, () => finishTalentOrder(o.id), '已完成')}
                    >
                      完成
                    </button>
                  )}
                  {tab === 'mine' && (o.status === 'requested' || o.status === 'accepted') && (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => act(o.id, () => cancelTalentOrder(o.id), '已取消预约')}
                    >
                      取消预约
                    </button>
                  )}
                  {tab === 'mine' && o.status === 'done' && (
                    <button
                      type="button"
                      className="chip on"
                      onClick={() => nav('/s/community/review?type=talent&id=' + o.id)}
                    >
                      评价
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
