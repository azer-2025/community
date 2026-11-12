import { Lightbulb, Target, Trophy } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { parentReport } from '../api';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/** 学习周报（B5-45）：每周日推给家长，站内信点进来就是这页。 */
export default function Report() {
  const { id, rid } = useParams();
  const [r, reload, error] = useLoad(() => parentReport(Number(id), Number(rid)), [id, rid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!r) return <Loading />;
  const d = r.data;
  const max = Math.max(...d.minutes, 1);
  return (
    <div className="r-page">
      <NavBar title={`${r.child.nickname}的学习周报`} />
      <div className="r-scroll st-pad">
        <div className="st-hero st-rise">
          <small>
            {d.week_start} ～ {d.week_end}
          </small>
          <h2>这周学了 {d.total_minutes} 分钟</h2>
          <p>
            {d.days_used} 天打开过成长伙伴，问了 {d.questions} 道题，自己做出来 {d.solved} 道。
          </p>
        </div>
        <div className="r-card st-bars week" role="img" aria-label="这周每天用了多少分钟">
          {d.minutes.map((m, i) => (
            <div key={WEEK[i]} className="st-col">
              <i style={{ height: `${Math.round((m / max) * 96)}px`, animationDelay: `${i * 40}ms` }} />
              <b>{m || ''}</b>
              <small>周{WEEK[i]}</small>
            </div>
          ))}
        </div>
        <div className="st-report-grid">
          <div className="r-card">
            <Trophy size={20} />
            <strong>{d.solved}</strong>
            <small>道自己做出来</small>
          </div>
          <div className="r-card">
            <Target size={20} />
            <strong>{Object.keys(d.subjects).join('、') || '—'}</strong>
            <small>问过的科目</small>
          </div>
        </div>
        {d.weak.length > 0 && (
          <div className="r-card st-report-sec">
            <h3>还要多练的知识点</h3>
            <p>{d.weak.join('、')}</p>
            <small>孩子问过、还没讲会的题最多的几个知识点，可以陪他再练练。</small>
          </div>
        )}
        {d.explained.length > 0 && (
          <div className="r-card st-report-sec">
            <h3>
              <Lightbulb size={16} /> 问过的知识点
            </h3>
            <p>{d.explained.join('、')}</p>
          </div>
        )}
        <p className="st-hint">内容安全这周拦下 {d.blocked} 次（不显示原话）。</p>
      </div>
    </div>
  );
}
