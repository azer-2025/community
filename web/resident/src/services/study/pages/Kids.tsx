import {
  ArrowUpRight,
  BookMarked,
  CalendarCheck2,
  Camera,
  Check,
  ChevronRight,
  CircleAlert,
  ImageUp,
  Keyboard,
  Lightbulb,
  MessageCircleMore,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, type Photo, Sk, Skeleton, shrinkPhoto, useLoad, useTitle, useToast } from '../../../components';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { KidsWorkspaceHeader } from '../../../kids/KidsWorkspace';
import { loadPlans, type PlanItem, SUBJECT_NAMES, togglePlanItem } from '../../../kids/plan-store';
import { askText, kidsMe, myQuestions, type Question, recognize } from '../api';
import { isLocked, useClock } from '../clock';

type Step =
  | { s: 'pick' }
  | { s: 'typing' }
  | { s: 'reading'; photo: Photo }
  | { s: 'done'; photo: Photo; q: Question }
  | { s: 'failed'; photo: Photo; error: string };

/** 儿童模式下的成长伙伴首页：苹果学习工作台 + 今日任务闭环 + 拍题/打字双模 + 错题本/知识点 + 接着讲 */
export default function Kids() {
  useTitle('成长伙伴');
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useClock();
  const [me, reload, error] = useLoad(kidsMe);
  const [recent] = useLoad(myQuestions);
  const [plans, setPlans] = useState<PlanItem[]>(loadPlans);
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const photo = step.s === 'reading' || step.s === 'done' || step.s === 'failed' ? step.photo : null;

  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  if (error) return <ErrorState message={error} onRetry={reload} />;

  const pick = async (file: File) => {
    let p: Photo;
    try {
      p = await shrinkPhoto(file);
    } catch (e) {
      toast((e as Error).message, 'err');
      return;
    }
    setStep({ s: 'reading', photo: p });
    try {
      setStep({ s: 'done', photo: p, q: await recognize(p.blob) });
    } catch (e) {
      if (isLocked(e)) {
        setStep({ s: 'pick' });
        refresh();
        return;
      }
      setStep({ s: 'failed', photo: p, error: (e as Error).message });
    }
  };

  const again = () => input.current?.click();

  const sendText = async () => {
    setBusy(true);
    try {
      const q = await askText(text);
      navigate(`/s/study/q/${q.id}`);
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  const onToggleTask = (id: string) => {
    setPlans(togglePlanItem(id));
  };

  const todayTodos = plans.filter((p) => p.day === 'today' && !p.done).slice(0, 2);
  const going = (recent ?? []).filter((q) => !q.solved && q.turn_count > 0).slice(0, 3);

  return (
    <div className="r-page kw-page">
      <div className="r-scroll">
        <div className="kw-wrap">
          {me ? (
            <KidsWorkspaceHeader
              avatar={me.nickname}
              title={`你好，${me.nickname}`}
              subtitle={`${me.grade} · 成长伙伴`}
            />
          ) : (
            <KidsHeadSkeleton />
          )}

          <KidsSwitch current="study" />

          {todayTodos.length > 0 && (
            <section className="kw-today-card kw-in" style={{ '--i': 1 } as CSSProperties} aria-label="今日学习任务">
              <div className="kw-today-head">
                <strong>
                  <CalendarCheck2 size={15} strokeWidth={2.2} />
                  今日学习任务（{todayTodos.length}）
                </strong>
                <Link to="/s/learning-plan/">
                  全部计划
                  <ChevronRight size={14} />
                </Link>
              </div>
              <div className="kw-today-list">
                {todayTodos.map((item) => (
                  <div key={item.id} className="kw-today-row">
                    <button
                      type="button"
                      className={`kw-today-check${item.done ? ' is-done' : ''}`}
                      aria-label={`完成 ${item.title}`}
                      onClick={() => onToggleTask(item.id)}
                    >
                      <Check size={13} strokeWidth={3} />
                    </button>
                    <Link to={item.link?.to ?? '/s/learning-plan/'} className="kw-today-main">
                      <b>{item.title}</b>
                      <small>
                        {SUBJECT_NAMES[item.subject]} · {item.time} · {item.minutes} 分钟
                      </small>
                    </Link>
                    {item.link && (
                      <Link to={item.link.to} className="kw-today-go">
                        去练
                        <ArrowUpRight size={12} strokeWidth={2.4} />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {step.s === 'pick' && (
            <section className="kw-hero-card kw-in" style={{ '--i': 2 } as CSSProperties}>
              <div className="kw-hero-top">
                <span className="kw-hero-icon" aria-hidden="true">
                  <Camera size={28} strokeWidth={1.9} />
                </span>
                <div className="kw-hero-copy">
                  <strong>今天哪道题想一起看看？</strong>
                  <p>拍一道题或打字问，一步步讲思路不直接给答案</p>
                </div>
              </div>
              <div className="kw-hero-btns">
                <button type="button" className="kd-a-btn-primary" onClick={again}>
                  <Camera size={16} strokeWidth={2.1} />
                  拍一道题
                </button>
                <button type="button" className="kd-a-btn-ghost" onClick={() => setStep({ s: 'typing' })}>
                  <Keyboard size={16} strokeWidth={2} />
                  打字问
                </button>
              </div>
            </section>
          )}

          {step.s === 'typing' && (
            <section className="kw-panel-card kw-in">
              <h3>
                <Keyboard size={18} />
                把题目写下来
              </h3>
              <textarea
                className="kw-textarea"
                rows={4}
                maxLength={300}
                placeholder="比如：一个数的3倍是42，这个数是多少？"
                aria-label="题目"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="kd-a-btns">
                <button type="button" className="kd-a-btn-ghost" onClick={() => setStep({ s: 'pick' })} disabled={busy}>
                  取消
                </button>
                <button type="button" className="kd-a-btn-primary" onClick={sendText} disabled={busy || !text.trim()}>
                  {busy ? '思考中…' : '开始讲'}
                </button>
              </div>
            </section>
          )}

          {photo && (
            <figure className="st-photo st-rise">
              <img src={photo.url} alt="拍的题" />
              {step.s === 'reading' && (
                <figcaption>
                  <span className="st-scan" />
                  <span className="r-spinner" />
                  正在认题，等几秒…
                </figcaption>
              )}
            </figure>
          )}

          {step.s === 'done' && (
            <section className="kw-panel-card kw-in">
              <h3>
                <Sparkles size={18} />
                我认出来的题目
              </h3>
              {step.q.figure && <p className="st-figure">图上有：{step.q.figure}</p>}
              <p className="st-question">{step.q.question}</p>
              <div className="kd-a-btns">
                <button type="button" className="kd-a-btn-ghost" onClick={again}>
                  <ImageUp size={16} />
                  认错了重拍
                </button>
                <button type="button" className="kd-a-btn-primary" onClick={() => navigate(`/s/study/q/${step.q.id}`)}>
                  <MessageCircleMore size={16} />
                  就讲这道
                </button>
              </div>
            </section>
          )}

          {step.s === 'failed' && (
            <section className="kw-panel-card is-err kw-in">
              <h3>
                <CircleAlert size={18} />
                {step.error}
              </h3>
              <button type="button" className="kd-a-btn-primary" onClick={again}>
                <RotateCcw size={16} />
                重拍一道
              </button>
            </section>
          )}

          <div className="kw-bento-grid kw-in" style={{ '--i': 3 } as CSSProperties}>
            <Link to="/s/study/wrong" className="kw-bento-tile">
              <span className="kw-bento-ico rose" aria-hidden="true">
                <BookMarked size={20} strokeWidth={2} />
              </span>
              <strong>错题本</strong>
              <small>不会的题自动收在这</small>
            </Link>
            <Link to="/s/study/explain" className="kw-bento-tile">
              <span className="kw-bento-ico emerald" aria-hidden="true">
                <Lightbulb size={20} strokeWidth={2} />
              </span>
              <strong>讲讲知识点</strong>
              <small>把一个概念彻底弄懂</small>
            </Link>
          </div>

          {!recent && <GoingSkeleton />}
          {going.length > 0 && (
            <section className="kw-in" style={{ '--i': 4 } as CSSProperties}>
              <h3 className="kw-sec-title">接着讲</h3>
              <div className="kw-list" style={{ marginTop: 8 }}>
                {going.map((q) => (
                  <Link key={q.id} to={`/s/study/q/${q.id}`} className="kw-row">
                    <span className="kw-row-main">
                      <strong>{q.question}</strong>
                      <small>{q.knowledge || q.subject || '还没讲完'}</small>
                    </span>
                    <ChevronRight size={18} className="kw-chev" />
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pick(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

function KidsHeadSkeleton() {
  return (
    <Skeleton className="kw-header">
      <div className="kw-head-left">
        <Sk w={42} h={42} r={14} />
        <div className="kw-head-tx" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Sk w={110} h={18} r={6} />
          <Sk w={84} h={12} r={5} />
        </div>
      </div>
      <Sk w={86} h={36} r={999} />
    </Skeleton>
  );
}

function GoingSkeleton() {
  return (
    <Skeleton>
      <h3 className="kw-sec-title">接着讲</h3>
      <div className="kw-list" style={{ marginTop: 8 }}>
        {['78%', '84%'].map((w) => (
          <div key={w} className="kw-row">
            <span className="kw-row-main" style={{ gap: 6 }}>
              <Sk w={w} h={16} />
              <Sk w={64} h={12} />
            </span>
            <Sk w={16} h={16} r={4} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
