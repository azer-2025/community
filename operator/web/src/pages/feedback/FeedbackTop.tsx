import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { HBars } from '../../components/charts';
import { Card, LoadError, Loading, PageHead, useLoad } from '../../components/ui';

interface Top {
  pairs: { agent: string; tag: string; tag_name: string; count: number }[];
  clusters: { sample: string; count: number; ids: number[]; tag_name: string; agent: string }[];
  by_tag: { tag: string; name: string; count: number }[];
}

/** 高频问题 TOP：反馈最多的问题优先迭代。相近的反馈按文字相似度归成一类。 */
export default function FeedbackTop() {
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api<Top>('/api/feedback/top'));
  if (error) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead title="高频问题" sub="自动汇总反馈最多的问题，作为下一轮智能体迭代的优先级依据" />
      <div className="grid g-1-2">
        <div className="stack" style={{ gap: 16 }}>
          <Card title="按问题标签">
            <HBars items={data.by_tag.map((t) => ({ name: t.name, value: t.count }))} />
          </Card>
          <Card title="智能体 × 标签" flush>
            <ul className="list">
              {data.pairs.map((p, i) => (
                <li key={p.agent + p.tag}>
                  <span className="num muted" style={{ width: 16 }}>
                    {i + 1}
                  </span>
                  <div className="li-main">
                    <div className="li-title">{p.agent}</div>
                    <div className="li-sub">{p.tag_name}</div>
                  </div>
                  <b className="num">{p.count}</b>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card title="相近问题归类" hint="按反馈文字相似度" flush>
          <ul className="list">
            {data.clusters.map((c, i) => (
              <li key={c.ids.join()} style={{ alignItems: 'flex-start' }}>
                <span className="num" style={{ width: 22, fontWeight: 650 }}>
                  {i + 1}
                </span>
                <div className="li-main">
                  <div style={{ fontWeight: 550 }}>{c.sample}</div>
                  <div className="row wrap" style={{ marginTop: 6 }}>
                    <span className="tag">{c.tag_name}</span>
                    <span className="muted small">{c.agent}</span>
                    {c.ids.map((id) => (
                      <button key={id} className="link small" onClick={() => navigate(`/feedback/list?id=${id}`)}>
                        #{id}
                      </button>
                    ))}
                  </div>
                </div>
                <b className="num" style={{ fontSize: 18 }}>
                  {c.count}
                </b>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
