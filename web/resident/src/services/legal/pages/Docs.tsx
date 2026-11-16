import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, dayText, getDocs, getMeta } from '../api';

/** 模板和文书还没回来：「选一个模板」几行（图标、模板名、要填哪些）+「我起草的」一行（图标、文书名、日期） */
function DocsSkeleton() {
  return (
    <Skeleton>
      <h3 className="lg-h3">选一个模板</h3>
      <div className="lg-list">
        {[
          ['16%', '82%'],
          ['22%', '70%'],
          ['42%', '88%'],
          ['28%', '76%'],
        ].map(([a, b]) => (
          <div key={a + b} className="lg-row">
            <Emoji e="📝" size={21} tile={40} color="var(--lg)" />
            <span>
              <Sk w={a} h={15} r={5} style={{ margin: '3px 0' }} />
              <Sk w={b} h={13} r={5} style={{ margin: '3px 0' }} />
              <Sk w="30%" h={13} r={5} style={{ margin: '3px 0' }} />
            </span>
            <ChevronRight size={18} />
          </div>
        ))}
      </div>
      <h3 className="lg-h3">我起草的</h3>
      <div className="lg-list">
        <div className="lg-row">
          <Emoji e="📄" size={21} tile={40} color="var(--lg)" />
          <span>
            <Sk w="16%" h={15} r={5} style={{ margin: '3px 0' }} />
            <Sk w="24%" h={13} r={5} style={{ margin: '3px 0' }} />
          </span>
          <ChevronRight size={18} />
        </div>
      </div>
    </Skeleton>
  );
}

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
          <DocsSkeleton />
        ) : (
          <>
            <h3 className="lg-h3">选一个模板</h3>
            <div className="lg-list">
              {data[0].templates.map((t) => (
                <Link key={t.key} to={`${BASE}/docs/new/${t.key}`} className="lg-row">
                  <Emoji e="📝" size={21} tile={40} color="var(--lg)" />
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
                    <Emoji e="📄" size={21} tile={40} color="var(--lg)" />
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
