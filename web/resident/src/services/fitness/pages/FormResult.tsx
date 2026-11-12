import { CircleCheck, ShieldAlert, Wrench } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { BASE, getForm } from '../api';
import { AiTag } from './Home';

/** 动作纠正结果：做得好的、要改的、安全提醒；没看清的提示怎么重拍。 */
export default function FormResult() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [r, reload, error] = useLoad(() => getForm(Number(id)), [id]);

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!r) body = <Loading />;
  else {
    const a = r.advice;
    body = (
      <>
        <p className="ft-tip">
          {r.exercise} · {r.photos} 张照片 <AiTag />
        </p>
        {!a.visible ? (
          <div className="r-card ft-intro">
            <h2>这次没看清</h2>
            <p>{a.safety || '请从侧面拍，让全身都在画面里，光线亮一点再试一次。'}</p>
          </div>
        ) : (
          <>
            {a.good.length > 0 && (
              <section className="r-card ft-adv">
                <h3>
                  <CircleCheck size={18} /> 做得好的
                </h3>
                <ul>
                  {a.good.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              </section>
            )}
            <section className="r-card ft-adv fix">
              <h3>
                <Wrench size={18} /> 要改的
              </h3>
              {a.fixes.length ? (
                <ol>
                  {a.fixes.map((f) => (
                    <li key={f.problem}>
                      <b>{f.problem}</b>
                      <span>{f.how}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ft-sub">从照片上看动作挺标准，保持住。</p>
              )}
            </section>
            {a.safety && (
              <div className="ft-warn">
                <ShieldAlert size={18} />
                <span>{a.safety}</span>
              </div>
            )}
          </>
        )}
        <p className="ft-note">{r.disclaimer}</p>
      </>
    );
  }
  return (
    <div className="r-page ft-page">
      <NavBar title="动作建议" />
      <div className="r-scroll ft-scroll">{body}</div>
      {r && (
        <div className="ft-actions">
          <Button block kind="ghost" onClick={() => navigate(`${BASE}/form`, { replace: true })}>
            再拍一次
          </Button>
        </div>
      )}
    </div>
  );
}
