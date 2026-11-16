import { Camera, ChevronRight, History as HistoryIcon } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getRecords, timeText } from '../api';
import { rise } from '../parts';

const TABS: [string, string][] = [
  ['', '全部'],
  ['write', '写作'],
  ['translate', '翻译'],
  ['polish', '润色校对'],
];

/** 历史记录：按模式筛，点进去看结果、复制、删除。 */
export default function History() {
  const [params, setParams] = useSearchParams();
  const mode = params.get('m') ?? '';
  const [data, reload, error] = useLoad(() => getRecords(mode), [mode]);
  return (
    <div className="r-page wr-page">
      <NavBar title="历史记录" />
      <div className="r-scroll wr-scroll flat">
        <div className="wr-chips scroll">
          {TABS.map(([k, name]) => (
            <button
              key={k}
              type="button"
              aria-pressed={mode === k}
              onClick={() => setParams(k ? { m: k } : {}, { replace: true })}
            >
              {name}
            </button>
          ))}
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HistorySkeleton />
        ) : data.items.length === 0 ? (
          <div className="wr-empty wr-in">
            <span>
              <HistoryIcon size={28} strokeWidth={1.6} />
            </span>
            <b>还没有记录</b>
            <p>写过的、翻译过的、润色过的都会留在这里，换手机登录也能看到。</p>
            <Link to={BASE} className="r-btn">
              去试试
            </Link>
          </div>
        ) : (
          <div className="wr-list wr-top" key={mode}>
            {data.items.map((r, k) => (
              <Link key={r.id} to={`${BASE}/r/${r.id}`} className="wr-card wr-in" style={rise(k)}>
                <span className="wr-card-top">
                  <b>{r.title}</b>
                  <span className="wr-tag gray">{r.mode_name}</span>
                </span>
                <p className="wr-clip">{r.preview}</p>
                <span className="wr-meta">
                  {r.from_photo && <Camera size={13} />}
                  {timeText(r.created_at)} · 约 {r.tokens} Token
                  <ChevronRight size={17} className="wr-go" />
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 历史记录的骨架：筛选胶囊照常，四张记录卡（标题 + 灰色模式标签、两行预览、时间用量一行） */
function HistorySkeleton() {
  return (
    <Skeleton className="wr-list wr-top">
      {['46%', '38%', '52%', '30%'].map((w) => (
        <div key={w} className="wr-card">
          <span className="wr-card-top">
            <Sk w={w} h={17} style={{ marginTop: 3 }} />
            <Sk w={40} h={22} r={11} />
          </span>
          <SkText widths={['96%', '64%']} size={14} gap={9} style={{ marginTop: 10 }} />
          <Sk w={150} h={13} style={{ marginTop: 12 }} />
        </div>
      ))}
    </Skeleton>
  );
}
