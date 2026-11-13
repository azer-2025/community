import { ChevronRight, Hammer, UserRoundPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState } from '../../../components';
import { getOpcMeta, listStudios, type OpcMeta, type Studio } from '../opc-api';
import { Chips } from '../ui';
import { StudioCard } from './look';
import './opc.css';

/** 手艺人各页的路径（代码里的域名还叫 opc，居民看不到） */
export const OPC = '/s/community/opc';

/**
 * 社区页的「接单赚钱」一栏（D-140）：有手艺的居民开个主页，邻居看了点「找 TA 帮忙」。
 * 顶上是我的主页入口；下面按分类筛手艺人，社区推荐的排最前（后端排好，标「推荐」）。
 */
export function ProsPane() {
  const [opc, setOpc] = useState<OpcMeta>();
  const [field, setField] = useState('');
  const [studios, setStudios] = useState<Studio[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const loadMeta = useCallback(() => {
    getOpcMeta().then(setOpc, (e: Error) => setError(e.message));
  }, []);
  useEffect(loadMeta, [loadMeta]);
  const load = useCallback(() => {
    setError('');
    setStudios(undefined);
    listStudios(field).then(setStudios, (e: Error) => setError(e.message));
  }, [field]);
  useEffect(load, [load]);

  const mine = opc?.mine;
  return (
    <>
      <section className="op-hero">
        <Hammer className="op-hero-mark" size={120} strokeWidth={1} aria-hidden />
        <p className="op-hero-kicker">接单赚钱</p>
        <h2>有手艺，邻居就是回头客</h2>
        <p className="op-hero-sub">修家电、做蛋糕、教孩子、陪老人……亮出你会的，邻居有事来找你</p>
        <div className="op-hero-stats">
          {[
            [opc?.overview.studios, '位手艺人'],
            [opc?.overview.open_needs, '条需求等人接'],
            [opc?.overview.solved_this_month, '本月帮成'],
          ].map(([n, label]) => (
            <div key={label as string}>
              <b>{n ?? '–'}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <button
        type="button"
        className="op-mine-entry"
        onClick={() => nav(mine?.status === 'approved' ? `${OPC}/studio/${mine.id}` : `${OPC}/join`)}
      >
        <span className="op-entry-i">
          <UserRoundPlus size={22} strokeWidth={1.9} />
        </span>
        <span className="op-mine-tx">
          <b>{mine ? '我的手艺主页' : '我也有手艺，开个主页'}</b>
          <small className={mine ? `op-st-${mine.status}` : ''}>
            {mine ? mine.status_name : '免费，社区审核后邻居就能看到'}
          </small>
        </span>
        <ChevronRight size={18} />
      </button>

      <div className="op-sec-h">
        <h2>社区手艺人</h2>
        {studios && <small>{studios.length} 位</small>}
      </div>
      {opc && (
        <Chips
          className="op-sticky"
          items={[['', '全部'], ...(Object.entries(opc.fields) as [string, string][])]}
          value={field}
          onChange={setField}
        />
      )}
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-list">
        {!studios && !error && [0, 1, 2].map((i) => <i key={i} className="sk op-studio-sk wide" />)}
        {studios?.length === 0 && (
          <p className="cm-empty">{field ? '这一类还没有手艺人' : '还没有手艺人，第一个就是你'}</p>
        )}
        {studios?.map((s, i) => (
          <StudioCard key={s.id} s={s} i={i} onOpen={() => nav(`${OPC}/studio/${s.id}`)} />
        ))}
      </div>
      {studios && studios.length > 0 && <div className="cm-end">先在私信里谈好，钱线下结，平台不经手</div>}
    </>
  );
}
