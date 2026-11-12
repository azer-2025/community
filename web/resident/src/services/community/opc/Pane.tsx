import { Armchair, BadgePlus, CalendarHeart, ChevronRight, HandCoins, Rocket } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState } from '../../../components';
import type { Meta } from '../api';
import { getOpcMeta, listStudios, type OpcMeta, type Studio } from '../opc-api';
import { StudioCard, tint } from './look';
import { Needs } from './Needs';
import './opc.css';

export const OPC = '/s/community/opc';

/**
 * 社区页的「社区OPC」一栏（D-124）：概览、四个孵化入口、主理人（横着滑）、需求（原来的求助）。
 * 一人公司 = One Person Company：社区里开一人公司的居民亮出能做的服务，接邻居发的需求。
 */
export function OpcPane({ meta }: { meta: Meta }) {
  const [opc, setOpc] = useState<OpcMeta>();
  const [studios, setStudios] = useState<Studio[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    Promise.all([getOpcMeta(), listStudios()]).then(
      ([m, s]) => {
        setOpc(m);
        setStudios(s);
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const mine = opc?.mine;
  const entries = [
    {
      key: 'join',
      icon: BadgePlus,
      color: '#3370ff',
      label: mine ? '我的工作室' : '我要入驻',
      sub: mine ? mine.status_name : '开一人公司',
      to: mine?.status === 'approved' ? `${OPC}/studio/${mine.id}` : `${OPC}/join`,
    },
    { key: 'space', icon: Armchair, color: '#20a35a', label: '预约工位', sub: '工位、会议室', to: `${OPC}/space` },
    { key: 'policy', icon: HandCoins, color: '#e2a400', label: '扶持政策', sub: '创业补贴', to: `${OPC}/policy` },
    { key: 'events', icon: CalendarHeart, color: '#ef6c9c', label: 'OPC 活动', sub: '沙龙、培训', to: `${OPC}/events` },
  ];

  return (
    <>
      <section className="op-hero">
        <Rocket className="op-hero-mark" size={120} strokeWidth={1} aria-hidden />
        <p className="op-hero-kicker">汉阳澍 · 社区OPC</p>
        <h2>一个人，也能开公司</h2>
        <p className="op-hero-sub">邻居有事发需求，社区里的主理人来接单</p>
        <div className="op-hero-stats">
          {[
            [opc?.overview.studios, '入驻主理人'],
            [opc?.overview.open_needs, '等人接的需求'],
            [opc?.overview.solved_this_month, '本月解决'],
          ].map(([n, label]) => (
            <div key={label as string}>
              <b>{n ?? '–'}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <nav className="op-entries" aria-label="社区OPC 服务">
        {entries.map(({ key, icon: Icon, color, label, sub, to }) => (
          <button key={key} style={tint(color)} onClick={() => nav(to)}>
            <span className="op-entry-i">
              <Icon size={22} strokeWidth={1.9} />
            </span>
            <b>{label}</b>
            <small className={key === 'join' && mine ? `op-st-${mine.status}` : ''}>{sub}</small>
          </button>
        ))}
      </nav>

      <div className="op-sec-h">
        <h2>主理人</h2>
        <button className="op-more" onClick={() => nav(`${OPC}/studios`)}>
          全部 {studios ? studios.length : ''}
          <ChevronRight size={15} />
        </button>
      </div>
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-rail">
        {!studios && !error && [0, 1].map((i) => <i key={i} className="sk op-studio-sk" />)}
        {studios?.slice(0, 8).map((s, i) => (
          <StudioCard key={s.id} s={s} i={i} rail onOpen={() => nav(`${OPC}/studio/${s.id}`)} />
        ))}
        {studios?.length === 0 && <p className="cm-empty small">还没有主理人入驻，第一个就是你</p>}
      </div>

      <Needs meta={meta} />
    </>
  );
}
