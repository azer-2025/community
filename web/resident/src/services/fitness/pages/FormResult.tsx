import { CircleCheck, ShieldAlert, Wrench } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getForm } from '../api';
import { AiTag } from './Home';

/** 动作纠正结果：做得好的、要改的、安全提醒；没看清的提示怎么重拍。 */
export default function FormResult() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [r, reload, error] = useLoad(() => getForm(Number(id)), [id]);

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!r) body = <FormResultSkeleton />;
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

/** 动作建议骨架：动作和张数一行、「做得好的」卡（两条）、「要改的」卡（两条，每条问题 + 两行做法）、安全提醒条 */
function FormResultSkeleton() {
  return (
    <Skeleton>
      <Sk w={150} h={15} style={{ margin: '14px 20px 0' }} />
      <section className="r-card ft-adv">
        <Sk w={100} h={17} className="ft-sk-green" style={{ marginTop: 6 }} />
        <SkText widths={['84%', '76%']} size={17} gap={18} style={{ margin: '18px 0 8px 20px' }} />
      </section>
      <section className="r-card ft-adv fix">
        <Sk w={80} h={17} className="ft-sk-orange" style={{ marginTop: 6 }} />
        {['60%', '74%'].map((w) => (
          <div key={w} className="ft-sk-col" style={{ margin: '18px 0 0 20px', gap: 14 }}>
            <Sk w={w} h={17} />
            <SkText widths={['94%', '56%']} size={15} gap={13} />
          </div>
        ))}
      </section>
      <Sk h={46} r={12} className="ft-sk-orange ft-sk-warn" />
    </Skeleton>
  );
}
