import { Info, MessageSquareQuote } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getCompare, minutesText, rmb } from '../api';
import { CatIcon, Stars } from '../look';

/**
 * 比一比（B3-38、B5-40）：平台统一价，同一品类每项服务的价格、时长、每小时折算价；能接单的服务商按评分排，
 * 看完成单数、好评率、最近的评价。居民不挑服务商（D-115），下单后系统按评分、忙闲派单。
 */
export default function Compare() {
  const { category = '' } = useParams();
  const [data, reload, error] = useLoad(() => getCompare(category), [category]);
  const cheapest = data ? Math.min(...data.services.map((s) => s.per_hour)) : 0;
  return (
    <div className="r-page lf">
      <NavBar title={`比一比 · ${category}`} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="lf-note">
              <Info size={16} />
              <span>同一项服务谁来做都是平台统一价。下单后系统按评分和忙闲派单，不能指定哪一家。</span>
            </div>
            <div className="lf-st">价目</div>
            <div className="r-card lf-table">
              {data.services.map((s) => (
                <Link key={s.service} to={`/s/life/book?service=${encodeURIComponent(s.service)}`} className="lf-row">
                  <CatIcon category={category} size={36} />
                  <span className="lf-t">
                    <b>{s.service}</b>
                    <small>
                      {minutesText(s.minutes)} · 折合每小时 ¥{rmb(s.per_hour)}
                      {s.per_hour === cheapest && data.services.length > 1 && <em className="lf-best">最划算</em>}
                    </small>
                  </span>
                  <span className="lf-p">
                    {s.offer && <s>¥{rmb(s.price)}</s>}
                    <b>
                      <i>¥</i>
                      {rmb(s.pay)}
                    </b>
                  </span>
                </Link>
              ))}
            </div>
            <div className="lf-st">可能来的服务商 · 按评分排</div>
            {data.providers.length === 0 && <p className="lf-empty">这一类还没有服务商入驻</p>}
            {data.providers.map((p, i) => (
              <div key={p.name} className="r-card lf-prov lf-rise" style={{ '--i': i } as CSSProperties}>
                <div className="lf-prov-h">
                  <span className="lf-rank">{i + 1}</span>
                  <b>{p.name}</b>
                  {p.trial && <em className="lf-tag">试运营</em>}
                  {p.busy && <em className="lf-tag gray">这会儿较忙</em>}
                  <Stars value={p.rating} />
                </div>
                <div className="lf-prov-kv">
                  <span>
                    <b>{p.orders}</b>
                    <small>近 90 天完成</small>
                  </span>
                  <span>
                    <b>{p.good_rate === null ? '—' : `${p.good_rate}%`}</b>
                    <small>好评率</small>
                  </span>
                </div>
                {p.reviews.map((r) => (
                  <p key={`${r.on}${r.text}`} className="lf-review">
                    <MessageSquareQuote size={14} />
                    <span>
                      {r.text}
                      <small>
                        {r.who} · {r.stars} 星 · {r.on.slice(5)}
                      </small>
                    </span>
                  </p>
                ))}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
