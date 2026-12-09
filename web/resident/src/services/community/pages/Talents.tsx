import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { bookTalent, listTalents, type Slot, slotsOf, type Talent } from '../v5api';
import '../v5.css';
import '../sq-ui.css';

/** 邻居达人（按 sq.html 重排）：精简服务卡 + 右上「立即预约」 */
export default function Talents() {
  const nav = useNavigate();
  const load = useCallback(() => listTalents(), []);
  const [data, , error] = useLoad<Talent[]>(load);
  const [open, setOpen] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [msg, setMsg] = useState('');

  async function toggle(t: Talent) {
    setMsg('');
    if (open === t.id) {
      setOpen(0);
      return;
    }
    setOpen(t.id);
    try {
      setSlots(await slotsOf(t.id));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setSlots([]);
    }
  }

  async function book(talentId: number, slotId: number) {
    setMsg('');
    try {
      await bookTalent(talentId, slotId);
      setMsg('已约上，等达人确认');
      setSlots(await slotsOf(talentId));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setSlots(await slotsOf(talentId));
    }
  }

  return (
    <>
      <NavBar title="邻居达人" />
      <div className="sq-page">
        <div className="sq-head">
          <div className="sq-title">邻居达人</div>
          <div className="sq-sub">本小区的手艺人 · 实名邻居 · 上门服务</div>
          <div className="sq-search">
            <span>🛠️</span>
            <input placeholder="搜技能：水电、理发、家教…" readOnly value="" />
            <button type="button" className="sq-search-btn" onClick={() => nav('/s/community/talents/apply')}>
              我也能帮
            </button>
          </div>
        </div>

        <div className="sq-chips">
          <button type="button" className="sq-chip" onClick={() => nav('/s/community/talents/slots')}>
            我的档期
          </button>
          <button type="button" className="sq-chip" onClick={() => nav('/s/community/talents/orders')}>
            我的约
          </button>
          <button type="button" className="sq-chip" onClick={() => nav('/s/community/talents/apply')}>
            申请入驻
          </button>
        </div>

        {msg && <div className="sq-empty">{msg}</div>}
        {error && <div className="sq-empty">没取到：{error}</div>}
        {!data && !error && <div className="sq-empty">正在加载…</div>}
        {data && data.length === 0 && <div className="sq-empty">还没有达人入驻</div>}

        <div className="sq-list">
          {data?.map((t: Talent) => (
            <div className="sq-card" key={t.id} style={{ flexWrap: 'wrap' }}>
              <div className="sq-thumb" style={{ borderRadius: 14 }}>
                {t.skill_names[0]?.slice(0, 1) || '达'}
                <span className="sq-thumb-tag">邻居</span>
              </div>
              <div className="sq-body">
                <div className="sq-card-title">
                  {t.skill_names.join(' / ') || '邻里帮手'}
                  {t.accepts_home && (
                    <span className="sq-tag" style={{ marginLeft: 6 }}>
                      可上门
                    </span>
                  )}
                </div>
                <div className="sq-card-desc">{t.intro || t.service_area || '本小区'}</div>
                <div className="sq-tags">
                  <span className="sq-tag peach">⭐ {t.rating ?? '新'}</span>
                  <span className="sq-tag">服务 {t.service_count} 次</span>
                  <span className="sq-tag lilac">{t.service_area || '本小区'}</span>
                </div>
                <div className="sq-price">
                  <i>¥</i>
                  <em>{(t.price_fen / 100).toFixed(0)}</em>
                  <span>元/{t.price_unit}</span>
                </div>
              </div>
              <button type="button" className="sq-primary" style={{ alignSelf: 'flex-end' }} onClick={() => toggle(t)}>
                {open === t.id ? '收起档期' : '立即预约'}
              </button>

              {open === t.id && (
                <div style={{ width: '100%', borderTop: '1px solid var(--sq-line)', marginTop: 8, paddingTop: 8 }}>
                  {slots.length === 0 && <div className="sq-card-desc">这位达人还没排档期</div>}
                  {slots.map((s) => (
                    <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0' }}>
                      <div className="sq-meta" style={{ flex: 1 }}>
                        {s.start_at.slice(5, 16).replace('T', ' ')}–{s.end_at.slice(11, 16)} · {s.state_name}
                      </div>
                      <button
                        type="button"
                        className="sq-ghost blue"
                        disabled={s.state !== 'free'}
                        onClick={() => book(t.id, s.id)}
                      >
                        {s.state === 'free' ? '约这个时间' : '已被约'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
