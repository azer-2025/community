import { Camera, ChevronRight, FileText, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, dayText, getPeople, getReports, type Person } from '../api';
import { usePatient } from '../patient';

/** 看谁的报告：自己、我是授权家属的老人。 */
function Who({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  if (people.length < 2) return null;
  return (
    <div className="rp-who" role="tablist">
      {people.map((p) => {
        const on = p.me ? current === undefined : current === p.id;
        return (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'on' : ''}
            onClick={() => navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true })}
          >
            {p.me ? '我' : p.name}
          </button>
        );
      })}
    </div>
  );
}

export default function Home() {
  const { id, qs } = usePatient();
  const [people] = useLoad(getPeople, []);
  const [data, reload, error] = useLoad(() => getReports(id), [id]);
  const whose = data && !data.person.me ? `${data.person.name}的` : '我的';

  return (
    <div className="r-page rp-page">
      <NavBar title="报告解读" />
      <div className="r-scroll rp-scroll">
        {people && <Who people={people} current={id} />}
        <section className="rp-intro">
          <h2>看不懂体检单、化验单？</h2>
          <p>拍下来，用大白话给您讲每项指标是什么意思，哪些要复查、该挂哪个科。</p>
          <Link className="r-btn block rp-shoot" to={`${BASE}/new${qs}`}>
            <Camera size={20} />
            拍报告
          </Link>
        </section>

        <h3 className="r-sec-title">{whose}报告</h3>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : data.reports.length === 0 ? (
          <Empty>
            <FileText size={32} strokeWidth={1.6} />
            <p>还没有报告</p>
            <small>体检单、化验单拍下来，这里会留着解读，方便以后对比</small>
          </Empty>
        ) : (
          <ul className="rp-list">
            {data.reports.map((r) => (
              <li key={r.id}>
                <Link to={`${BASE}/r/${r.id}${qs}`} className="rp-row">
                  <span className="rp-row-ic">
                    <FileText size={20} />
                  </span>
                  <div className="rp-row-tx">
                    <b>{r.title}</b>
                    <small>
                      {r.kind_name} · {dayText(r.report_date ?? r.created_at)}
                      {r.hospital ? ` · ${r.hospital}` : ''}
                    </small>
                    <div className="rp-row-tags">
                      {r.urgent && <Pill tone="red">建议尽快就医</Pill>}
                      {r.abnormal > 0 ? (
                        <Pill tone="orange">{r.abnormal} 项异常</Pill>
                      ) : (
                        <Pill tone="green">指标都正常</Pill>
                      )}
                      {r.rechecks > 0 && <Pill tone="blue">{r.rechecks} 项要复查</Pill>}
                    </div>
                  </div>
                  <ChevronRight size={18} className="rp-row-go" />
                </Link>
              </li>
            ))}
          </ul>
        )}

        <p className="rp-note">
          <ShieldCheck size={16} />
          报告只有本人和授权家属能看；照片识别完就删，不保存。
        </p>
        <p className="rp-note">
          <TriangleAlert size={16} />
          解读由 AI 生成，仅供参考，不替代医生诊断。
        </p>
      </div>
    </div>
  );
}
