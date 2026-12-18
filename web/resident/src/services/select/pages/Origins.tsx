import { ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, Empty, ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, listOrigins } from '../api';
import { Art, dateText, Hero } from '../parts';

/** 产地溯源列表：每样优选商品从哪来、哪个基地、哪天采摘 / 出厂、检测结论；点进去看检测报告和溯源时间轴。 */
export default function Origins() {
  const [list, reload, error] = useLoad(listOrigins);
  const places = new Set(list?.items.map((p) => p.origin.place.split(' ')[0]));

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="产地溯源" />
      <div className="r-scroll sl-scroll">
        <Hero
          tone="green"
          title={
            <>
              吃的每一样
              <br />
              都查得到从哪来
            </>
          }
          sub="产地、基地、哪天摘的、检测结果，到站前每一步都记着"
          art={['🌾', '🧪', '🚚', '🏞️']}
        >
          <div className="sl-hero-nums">
            {list ? (
              <>
                <span>
                  <b>{list.items.length}</b> 样可溯源
                </span>
                <span>
                  来自 <b>{places.size}</b> 个省
                </span>
              </>
            ) : (
              <Sk w={170} h={18} r={6} />
            )}
          </div>
        </Hero>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <Skeleton className="sl-list">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="sl-card sl-or">
                <Sk w={60} h={60} r={19} />
                <span className="sl-or-tx">
                  <SkText widths={['46%', '80%', '56%']} size={13} gap={8} />
                </span>
              </div>
            ))}
          </Skeleton>
        ) : list.items.length === 0 ? (
          <Empty>还没有溯源信息</Empty>
        ) : (
          <div className="sl-list">
            {list.items.map((p, i) => (
              <Link
                key={p.id}
                to={`${BASE}/origin/${p.id}`}
                className="sl-card sl-or"
                style={{ '--i': Math.min(i, 8) } as CSSProperties}
              >
                <Art e={p.emoji} color={p.color} size={60} />
                <span className="sl-or-tx">
                  <b>{p.name}</b>
                  <small>
                    <Emoji e="📍" size={12} /> {p.origin.place} · {p.origin.farm}
                  </small>
                  <em>
                    <Emoji e="✅" size={12} />
                    {dateText(p.origin.made_on)}
                    {p.origin.made_kind} · {p.origin.verdict}
                  </em>
                </span>
                <ChevronRight size={18} className="sl-chev" />
              </Link>
            ))}
          </div>
        )}
        {list && list.items.length > 0 && <p className="sl-foot">溯源和检测信息由社区运营上架商品时填写</p>}
      </div>
    </div>
  );
}
