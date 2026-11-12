import { ExternalLink, Music } from 'lucide-react';
import { useState } from 'react';
import { Empty, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getOperas } from '../api';

/** 听戏：按剧种挑一段，点开到外部网站收听（平台上不放有版权的音频）。 */
export default function Operas() {
  const [data, reload, error] = useLoad(getOperas);
  const [genre, setGenre] = useState('');
  const genres = [...new Set((data ?? []).map((o) => o.genre))];
  const list = (data ?? []).filter((o) => !genre || o.genre === genre);
  return (
    <div className="r-page cp-page">
      <NavBar title="听戏" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : data.length === 0 ? (
          <Empty>还没有曲目，过几天再来看看</Empty>
        ) : (
          <>
            <div className="cp-chips">
              {['', ...genres].map((g) => (
                <button key={g || 'all'} type="button" className={genre === g ? 'on' : ''} onClick={() => setGenre(g)}>
                  {g || '全部'}
                </button>
              ))}
            </div>
            <div className="cp-list">
              {list.map((o) => (
                <a key={o.id} className="cp-opera" href={o.link} target="_blank" rel="noreferrer">
                  <span className="cp-opera-ic">
                    <Music size={22} />
                  </span>
                  <span>
                    <b>{o.title}</b>
                    <small>
                      {o.genre} · {o.intro}
                    </small>
                  </span>
                  <ExternalLink size={18} />
                </a>
              ))}
            </div>
            <p className="cp-foot">点开会去外部网站收听，流量多的话最好连上家里的无线网。</p>
          </>
        )}
      </div>
    </div>
  );
}
