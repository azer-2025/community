import { ChevronRight, FilePlus2, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { BASE, dayText, getDocs, getMeta } from '../api';

/** 文书起草：选模板；我起草过的文书。 */
export default function Docs() {
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getDocs()]));
  return (
    <div className="r-page lg-page">
      <NavBar title="文书起草" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <h3 className="lg-h3">选一个模板</h3>
            <div className="lg-list">
              {data[0].templates.map((t) => (
                <Link key={t.key} to={`${BASE}/docs/new/${t.key}`} className="lg-row">
                  <FilePlus2 size={22} className="lg-ic" />
                  <span>
                    <b>{t.name}</b>
                    <small>要填：{t.fields.map((f) => f.label).join('、')}</small>
                  </span>
                  <ChevronRight size={18} />
                </Link>
              ))}
            </div>
            <h3 className="lg-h3">我起草的</h3>
            {data[1].length === 0 ? (
              <p className="lg-foot">还没有起草过文书，选上面的模板填一填就能生成。</p>
            ) : (
              <div className="lg-list">
                {data[1].map((d) => (
                  <Link key={d.id} to={`${BASE}/docs/${d.id}`} className="lg-row">
                    <FileText size={22} className="lg-ic" />
                    <span>
                      <b>{d.name}</b>
                      <small>{dayText(d.created_at)}</small>
                    </span>
                    <ChevronRight size={18} />
                  </Link>
                ))}
              </div>
            )}
            <p className="lg-foot">文书由 AI 按你填的内容生成，{data[0].disclaimer}；签字前请仔细核对。</p>
          </>
        )}
      </div>
    </div>
  );
}
