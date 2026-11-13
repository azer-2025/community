import { Lightbulb, Target, Trophy } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { parentReport } from '../api';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/** 学习周报（B5-45）：每周日推给家长，站内信点进来就是这页。 */
export default function Report() {
  const { id, rid } = useParams();
  const [r, reload, error] = useLoad(() => parentReport(Number(id), Number(rid)), [id, rid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!r) return <ReportSkeleton />;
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

/** 周报的骨架：蓝色总结卡（日期、几分钟、两行概况）、周一到周日 7 根柱子、两格小卡（数字 + 说明）、要多练的知识点卡 */
function ReportSkeleton() {
  return (
    <div className="r-page">
      <NavBar title="学习周报" />
      <Skeleton className="r-scroll st-pad">
        <div className="st-hero">
          <Sk w={170} h={14} />
          <Sk w={160} h={21} style={{ margin: '20px 0 14px' }} />
          <SkText widths={['94%', '30%']} size={15} gap={10} />
        </div>
        <div className="r-card st-bars week">
          {[96, 50, 80, 72, 2, 60, 88].map((h, i) => (
            <div key={WEEK[i]} className="st-col">
              <Sk w="100%" h={h} r="5px 5px 2px 2px" className="st-sk-blue" style={{ maxWidth: 26 }} />
              <Sk w={16} h={11} />
              <small>周{WEEK[i]}</small>
            </div>
          ))}
        </div>
        <div className="st-report-grid">
          {[24, 110].map((w) => (
            <div key={w} className="r-card st-sk-col">
              <Sk w={20} h={20} r={6} className="st-sk-warm" />
              <Sk w={w} h={19} r={6} />
              <Sk w={84} h={13} />
            </div>
          ))}
        </div>
        <div className="r-card st-report-sec st-sk-col">
          <Sk w={130} h={17} />
          <Sk w={200} h={17} className="st-sk-warm" />
          <SkText widths={['96%', '20%']} size={13} gap={9} />
        </div>
      </Skeleton>
    </div>
  );
}
