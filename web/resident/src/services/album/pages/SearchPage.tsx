import { SearchX } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { searchPhotos } from '../api';
import { MonthGrid } from '../timeline';
import { SearchBox } from './SearchBox';

/** 一句话搜照片（A4-34）：上面是管家听懂的条件，下面按月份排的结果；对话里照片卡的「看全部」也打开这里。 */
export default function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [result, reload, error] = useLoad(() => (q ? searchPhotos(q) : Promise.resolve(null)), [q]);
  return (
    <div className="r-page">
      <NavBar title="搜照片" />
      <div className="r-scroll">
        <SearchBox initial={q} replace autoFocus={!q} />
        {!q && (
          <p className="album-hint">说一句要找的照片，比如「去年春节在外婆家的照片」「小宝的生日」「爸爸跑步」。</p>
        )}
        {q && error && <ErrorState message={error} onRetry={reload} />}
        {q && !error && result === undefined && <Loading variant="grid" />}
        {result && (
          <>
            <div className="album-found">
              {(result.time || result.people.length > 0 || result.scenes.length > 0) && (
                <div className="album-found-chips">
                  {result.time && <span className="time">{result.time}</span>}
                  {result.people.map((p) => (
                    <span key={p.id} className="person">
                      {p.name}
                    </span>
                  ))}
                  {result.scenes.map((s) => (
                    <span key={s}># {s}</span>
                  ))}
                </div>
              )}
              <p>
                {result.total ? `找到 ${result.total} 张` : '没找到这样的照片'}
                {result.by === 'keywords' && <small> · 按关键词找的</small>}
              </p>
              {result.notes.map((n) => (
                <p key={n} className="album-found-note">
                  {n}
                </p>
              ))}
            </div>
            {result.items.length > 0 ? (
              <MonthGrid photos={result.items} />
            ) : (
              <div className="album-empty small">
                <SearchX size={36} strokeWidth={1.5} />
              </div>
            )}
            {result.total > result.items.length && (
              <p className="album-end">只列出最近的 {result.items.length} 张，说得具体些能找得更准</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
