import { Info, MessageSquareQuote } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { getCompare, minutesText, rmb } from '../api';
import { CatIcon, Stars } from '../look';

/** 比价还没回来：统一价说明、价目卡（几行服务：图标、名字、时长和每小时价、价格）、服务商卡（名次、名字、评分、完成单数和好评率、两条评价） */
function CompareSkeleton() {
  return (
    <Skeleton>
      <div className="lf-note">
        <Info size={16} />
        <span>同一项服务谁来做都是平台统一价。下单后系统按评分和忙闲派单，不能指定哪一家。</span>
      </div>
      <div className="lf-st">价目</div>
      <div className="r-card lf-table">
        {['46%', '30%'].map((w) => (
          <div key={w} className="lf-row">
            <Sk w={36} h={36} r={12} />
            <span className="lf-t">
              <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
              <Sk w="70%" h={13} r={5} style={{ margin: '2px 0' }} />
            </span>
            <span className="lf-p">
              <Sk w={34} h={12} r={4} style={{ marginBottom: 4 }} />
              <Sk w={52} h={20} r={6} />
            </span>
          </div>
        ))}
      </div>
      <div className="lf-st">可能来的服务商 · 按评分排</div>
      {[3, 1].map((n) => (
        <div key={n} className="r-card lf-prov">
          <div className="lf-prov-h">
            <Sk w={22} h={22} r={11} />
            <Sk w={72} h={17} r={6} style={{ margin: '3px 0' }} />
            <Sk w={40} h={15} r={5} style={{ marginLeft: 'auto' }} />
          </div>
          <div className="lf-prov-kv">
            {[0, 1].map((k) => (
              <span key={k}>
                <Sk w={40} h={17} r={6} style={{ margin: '3px 0' }} />
                <Sk w={64} h={12} r={4} style={{ margin: '2px 0' }} />
              </span>
            ))}
          </div>
          {Array.from({ length: n }, (_, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
            <div key={k} className="lf-review">
              <Sk w={14} h={14} r={4} style={{ marginTop: 2 }} />
              <span>
                <Sk w={90} h={13} r={5} style={{ margin: '2px 0 5px' }} />
                <Sk w={110} h={12} r={4} />
              </span>
            </div>
          ))}
        </div>
      ))}
    </Skeleton>
  );
}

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
          <CompareSkeleton />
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
