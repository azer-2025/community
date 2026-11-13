import { ChevronRight, Hammer, UserRoundPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText } from '../../../components';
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
              {opc ? <b key={String(n)}>{n ?? '–'}</b> : <i className="sk" aria-hidden />}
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
        {opc ? (
          <span className="op-mine-tx" key={mine?.status ?? 'none'}>
            <b>{mine ? '我的手艺主页' : '我也有手艺，开个主页'}</b>
            <small className={mine ? `op-st-${mine.status}` : ''}>
              {mine ? mine.status_name : '免费，社区审核后邻居就能看到'}
            </small>
          </span>
        ) : (
          <span className="op-mine-tx">
            <Sk w={150} h={16} />
            <Sk w={196} h={12} />
          </span>
        )}
        <ChevronRight size={18} />
      </button>

      <div className="op-sec-h">
        <h2>社区手艺人</h2>
        {studios && <small>{studios.length} 位</small>}
      </div>
      {opc ? (
        <Chips
          className="op-sticky"
          items={[['', '全部'], ...(Object.entries(opc.fields) as [string, string][])]}
          value={field}
          onChange={setField}
        />
      ) : (
        !error && (
          <div className="cm-chips op-sticky" aria-hidden>
            {[52, 70, 70, 70, 70].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
              <Sk key={i} w={w} h={32} />
            ))}
          </div>
        )
      )}
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-list">
        {!studios && !error && <StudioCardsSkeleton />}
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

/** 手艺人卡片的骨架：和 StudioCard 同一个外框（.op-studio）——色带上的分类胶囊、压在色带上的头像、招牌名和昵称、
 * 两行简介、两个标签、拿手活那一条、帮过几次 */
function StudioCardsSkeleton() {
  return (
    <Skeleton className="op-skel op-sk-stack">
      {[0, 1, 2].map((i) => (
        <div key={i} className="op-studio">
          <div className="op-studio-band sk-band">
            <Sk w={76} h={24} />
          </div>
          <div className="op-studio-body">
            <div className="op-studio-who">
              <Sk w={40} h={40} className="sk-av" />
              <span className="op-sk-col" style={{ gap: 6 }}>
                <Sk w={i === 1 ? 120 : 148} h={17} />
                <Sk w={104} h={12} />
              </span>
            </div>
            <SkText widths={['96%', i === 2 ? '48%' : '70%']} size={13} gap={9} style={{ marginTop: 12 }} />
            <div className="op-tags">
              <Sk w={64} h={24} r={8} />
              <Sk w={72} h={24} r={8} />
            </div>
            <Sk w="100%" h={40} r={12} style={{ marginTop: 12 }} />
            <Sk w={60} h={12} style={{ marginTop: 14 }} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}
