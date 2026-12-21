import {
  BookMarked,
  CalendarCheck2,
  Camera,
  Check,
  ChevronRight,
  CircleAlert,
  ImageUp,
  Keyboard,
  Lightbulb,
  Lock,
  MessageCircleMore,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, type Photo, Sk, Skeleton, shrinkPhoto, useLoad, useTitle, useToast } from '../../../components';
import kidsAvatar from '../../../kids/kids-avatar.jpg';
import { useKidsClock } from '../../../kids/KidsClock';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { KidsExitSheet } from '../../../kids/KidsWorkspace';
import { loadPlans, type PlanItem, SUBJECT_NAMES, togglePlanItem } from '../../../kids/plan-store';
import { askText, kidsMe, myQuestions, type Question, recognize } from '../api';
import { isLocked, useClock } from '../clock';

type Step =
  | { s: 'pick' }
  | { s: 'typing' }
  | { s: 'reading'; photo: Photo }
  | { s: 'done'; photo: Photo; q: Question }
  | { s: 'failed'; photo: Photo; error: string };

/** 儿童模式 1:1 苹果极简档案风首页：居中 3D 头像 + 双胶囊拍题/打字 + 三列指标栏 + 统一分组列表 + 底部 4-Tab 栏 */
export default function Kids() {
  useTitle('成长伙伴');
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useClock();
  const { status } = useKidsClock();
  const [me, reload, error] = useLoad(kidsMe);
  const [recent] = useLoad(myQuestions);
  const [plans, setPlans] = useState<PlanItem[]>(loadPlans);
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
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

  const leftMin = status ? Math.max(0, Math.ceil(status.left_seconds / 60)) : 60;
  const lowTime = status ? leftMin <= 5 : false;
  const todayTodos = plans.filter((p) => p.day === 'today' && !p.done);
  const going = (recent ?? []).filter((q) => !q.solved && q.turn_count > 0).slice(0, 3);

  return (
    <div className="r-page kw-page kw-profile-page">
      <div className="r-scroll">
        <div className="kw-prof-wrap">
          {/* 顶部极简栏：右上角圆形家长锁设置按钮 */}
          <header className="kw-prof-topbar">
            <button
              type="button"
              className="kw-prof-gear"
              aria-label="家长退出儿童模式"
              title="家长退出儿童模式"
              onClick={() => setExitOpen(true)}
            >
              <Lock size={18} strokeWidth={2} />
            </button>
          </header>

          {/* 居中 Hero：3D Memoji 头像 + 名字 + 副标题 + 双胶囊快捷操作 */}
          {me ? (
            <section className="kw-prof-hero kw-prof-in" style={{ '--i': 0 } as CSSProperties}>
              <div className="kw-prof-avatar">
                <img src={kidsAvatar} alt={me.nickname} />
              </div>
              <h1 className="kw-prof-name">{me.nickname}</h1>
              <p className="kw-prof-sub">{me.grade} · 成长伙伴</p>
              <div className="kw-prof-pills">
                <button type="button" className="kw-prof-pill is-primary" onClick={again}>
                  <Camera size={15} strokeWidth={2.1} />
                  拍一道题
                </button>
                <button type="button" className="kw-prof-pill" onClick={() => setStep({ s: 'typing' })}>
                  <Keyboard size={15} strokeWidth={2} />
                  打字问
                </button>
              </div>
            </section>
          ) : (
            <KidsHeroSkeleton />
          )}

          {/* 三列指标栏（1:1 复刻 Sent | Received | Rewards） */}
          <section className="kw-prof-stats kw-prof-in" style={{ '--i': 1 } as CSSProperties} aria-label="今日学习概览">
            <div className={`kw-prof-stat${lowTime ? ' is-low' : ''}`}>
              <small>剩余时长</small>
              <strong>{leftMin} 分钟</strong>
            </div>
            <Link to="/s/learning-plan/" className="kw-prof-stat">
              <small>今日任务</small>
              <strong>{todayTodos.length} 项</strong>
            </Link>
            <Link to="/s/study/wrong" className="kw-prof-stat">
              <small>进行中</small>
              <strong>{going.length} 题</strong>
            </Link>
          </section>

          {/* 打字提问 / 识题交互面板（仅在触发时优雅展开） */}
          {step.s === 'typing' && (
            <section className="kw-panel-card kw-prof-in">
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
            <section className="kw-panel-card kw-prof-in">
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
            <section className="kw-panel-card is-err kw-prof-in">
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

          {/* 统一柔灰大圆角分组列表卡（1:1 复刻参考图下方菜单列表） */}
          <section className="kw-prof-group kw-prof-in" style={{ '--i': 2 } as CSSProperties} aria-label="学习工具与任务">
            {todayTodos.slice(0, 2).map((item) => (
              <div key={item.id} className="kw-prof-row">
                <button
                  type="button"
                  className={`kw-prof-row-ico is-check${item.done ? ' is-done' : ''}`}
                  aria-label={`完成 ${item.title}`}
                  onClick={() => onToggleTask(item.id)}
                >
                  {item.done ? <Check size={18} strokeWidth={2.5} /> : <CalendarCheck2 size={19} strokeWidth={1.9} />}
                </button>
                <Link to={item.link?.to ?? '/s/learning-plan/'} className="kw-prof-row-link">
                  <span className="kw-prof-row-body">
                    <b>{item.title}</b>
                    <small>
                      {SUBJECT_NAMES[item.subject]} · {item.time} · {item.minutes} 分钟
                    </small>
                  </span>
                  <ChevronRight size={17} className="kw-prof-row-chev" />
                </Link>
              </div>
            ))}

            <Link to="/s/study/wrong" className="kw-prof-row">
              <span className="kw-prof-row-ico" aria-hidden="true">
                <BookMarked size={19} strokeWidth={1.9} />
              </span>
              <span className="kw-prof-row-body">
                <b>错题本</b>
                <small>不会的题自动收在这</small>
              </span>
              <ChevronRight size={17} className="kw-prof-row-chev" />
            </Link>

            <Link to="/s/study/explain" className="kw-prof-row">
              <span className="kw-prof-row-ico" aria-hidden="true">
                <Lightbulb size={19} strokeWidth={1.9} />
              </span>
              <span className="kw-prof-row-body">
                <b>讲讲知识点</b>
                <small>把一个概念彻底弄懂</small>
              </span>
              <ChevronRight size={17} className="kw-prof-row-chev" />
            </Link>

            {going.map((q) => (
              <Link key={q.id} to={`/s/study/q/${q.id}`} className="kw-prof-row">
                <span className="kw-prof-row-ico" aria-hidden="true">
                  <MessageCircleMore size={19} strokeWidth={1.9} />
                </span>
                <span className="kw-prof-row-body">
                  <b>{q.question}</b>
                  <small>接着讲 · {q.knowledge || q.subject || '还没讲完'}</small>
                </span>
                <ChevronRight size={17} className="kw-prof-row-chev" />
              </Link>
            ))}
          </section>
        </div>
      </div>

      {/* 固定底部 iOS 4-Tab 导航栏 */}
      <KidsSwitch current="study" />

      {/* 家长验证码退出儿童模式弹窗 */}
      <KidsExitSheet open={exitOpen} onClose={() => setExitOpen(false)} />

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

function KidsHeroSkeleton() {
  return (
    <Skeleton className="kw-prof-hero">
      <Sk w={92} h={92} r={999} />
      <div style={{ marginTop: 14 }}>
        <Sk w={96} h={26} r={8} />
      </div>
      <div style={{ marginTop: 8 }}>
        <Sk w={132} h={14} r={6} />
      </div>
    </Skeleton>
  );
}
