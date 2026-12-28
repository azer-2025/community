import { Archive, Camera, ChevronRight, Languages, PenLine, SpellCheck2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppleChipGroup, ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { getRecords, timeText } from '../api';
import { rise } from '../parts';
import { WORK_BASE as BASE } from './paths';
import { NavBar } from './WorkNavBar';

const TABS = [
  { value: '', label: '全部' },
  { value: 'write', label: '写作' },
  { value: 'translate', label: '翻译' },
  { value: 'polish', label: '润色校对' },
];
const ICON = { write: PenLine, translate: Languages, polish: SpellCheck2 };

export default function History() {
  const [params, setParams] = useSearchParams();
  const mode = params.get('m') ?? '';
  const [data, reload, error] = useLoad(() => getRecords(mode), [mode]);
  return (
    <div className="r-page wk-page">
      <NavBar title="历史记录" />
      <div className="r-scroll wk-scroll">
        <AppleChipGroup
          className="wk-seg wk-filters"
          ariaLabel="按类型筛选"
          variant="track"
          fullWidth
          options={TABS}
          value={mode}
          onChange={(m) => setParams(m ? { m } : {}, { replace: true })}
        />
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Skeleton className="wk-list">
            {['46%', '38%', '52%', '30%'].map((w) => (
              <div key={w} className="wk-row">
                <Sk w={w} h={19} />
                <SkText widths={['96%', '64%']} size={14} gap={9} style={{ marginTop: 10 }} />
              </div>
            ))}
          </Skeleton>
        ) : data.items.length === 0 ? (
          <div className="wk-empty wk-in">
            <Archive size={34} strokeWidth={1.6} aria-hidden="true" />
            <b>还没有记录</b>
            <p>写作、翻译和润色的结果会保存在这里。</p>
            <Link to={`${BASE}${mode ? `?m=${mode}` : ''}`} className="r-btn primary">
              去试试
            </Link>
          </div>
        ) : (
          <div className="wk-list ap-pane-enter" key={mode}>
            {data.items.map((r, k) => {
              const Icon = ICON[r.mode];
              return (
                <Link key={r.id} to={`${BASE}/r/${r.id}`} className="wk-row wk-in" style={rise(k)}>
                  <div className="wk-row-head">
                    <Icon size={18} aria-label={r.mode_name} />
                    <b>{r.title}</b>
                    {!r.tokens && <span className="wk-done">定稿</span>}
                    <ChevronRight size={17} aria-hidden="true" />
                  </div>
                  <p>{r.preview}</p>
                  <span className="wk-meta">
                    {r.from_photo && <Camera size={15} aria-label="拍照" />}
                    {timeText(r.created_at)}
                    {r.tokens > 0 && ` · 约 ${r.tokens} Token`}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
