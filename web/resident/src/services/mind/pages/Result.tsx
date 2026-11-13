import { HeartHandshake } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, dayText, getTest } from '../api';
import { Hotlines, SafetySheet } from './parts';

/** 测评结果：总分、级别、建议；建议转介的给入口，第 9 题有伤害自己念头的弹出援助热线。 */
export default function Result() {
  const { id } = useParams();
  const [r, reload, error] = useLoad(() => getTest(Number(id)), [id]);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (r?.high_risk) setSheet(true);
  }, [r]);

  return (
    <div className="r-page mi-page">
      <NavBar title="测评结果" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !r ? (
          <ResultSkeleton />
        ) : (
          <>
            <section className={`mi-result${r.refer ? ' warn' : ''}`}>
              <small>
                {r.scale_name} · {dayText(r.created_at)}
              </small>
              <div className="mi-score">
                <b>{r.score}</b>
                <span>/ {r.max} 分</span>
              </div>
              <h2>{r.level}</h2>
              <p>{r.advice}</p>
            </section>
            {r.high_risk && r.hotlines && r.hotlines.length > 0 && (
              <div className="mi-card danger">
                <p className="mi-card-t">你提到有过伤害自己的念头，请马上找人帮忙：</p>
                <Hotlines list={r.hotlines} />
              </div>
            )}
            {r.refer && (
              <Link to={`${BASE}/refer?from=test`} className="mi-suggest">
                <HeartHandshake size={20} />
                <span>转专业心理咨询师：留个电话，咨询师会联系你。</span>
              </Link>
            )}
            <p className="mi-note">
              量表只是筛查，不是诊断；分数只代表过去两周的情况。觉得不舒服、影响到生活了，请找专业的人看看。
            </p>
            {sheet && r.hotlines && <SafetySheet hotlines={r.hotlines} source="test" onClose={() => setSheet(false)} />}
          </>
        )}
      </div>
    </div>
  );
}

/** 结果卡（居中）：量表名和日期、大号分数、级别、两行建议；下面一段说明 */
function ResultSkeleton() {
  return (
    <Skeleton>
      <section className="mi-result mi-sk-center">
        <Sk w="56%" h={13} />
        <Sk w={96} h={50} r={10} style={{ margin: '14px 0 6px' }} />
        <Sk w={72} h={19} r={6} style={{ marginTop: 4 }} />
        <SkText
          widths={['92%', '58%']}
          size={14}
          gap={10}
          style={{ marginTop: 12, alignItems: 'center', width: '100%' }}
        />
      </section>
      <div className="mi-note">
        <SkText widths={['96%', '90%', '36%']} size={12} gap={9} />
      </div>
    </Skeleton>
  );
}
