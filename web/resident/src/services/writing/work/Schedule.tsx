import { Briefcase, Clock, FileText, LockKeyhole, Pause, PenLine, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup, useToast } from '../../../components';
import { AppleClockTimePicker } from '../../../components/AppleClockTimePicker';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../../bills/BillsUi';
import { BASE } from '../api';
import { loadWorkTasks, saveWorkTasks, type TaskPriority, type WorkTask } from './work-store';

type FilterTab = 'all' | 'open' | 'done';
type FocusPreset = '15' | '25' | '45';

const PRIORITY_LABEL: Record<TaskPriority, string> = {
  high: '高优先',
  medium: '常规',
  low: '低优先',
};

function fmtClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function WorkSchedule() {
  const navigate = useNavigate();
  const toast = useToast();
  const [tasks, setTasks] = useState<WorkTask[]>(loadWorkTasks);
  const [tab, setTab] = useState<FilterTab>('all');

  // 番茄专注计时器
  const [preset, setPreset] = useState<FocusPreset>('25');
  const [remain, setRemain] = useState(25 * 60);
  const [running, setRunning] = useState(false);

  // 新建个人任务抽屉
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('15:00');
  const [tag, setTag] = useState('工作');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setRemain((cur) => {
        if (cur <= 1) {
          setRunning(false);
          toast('本次专注已完成，休息 5 分钟吧');
          return Number(preset) * 60;
        }
        return cur - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, preset, toast]);

  const updateTasks = (next: WorkTask[]) => {
    setTasks(next);
    saveWorkTasks(next);
  };

  // FLIP 丝滑重排：勾选/取消完成或删除时，卡片按 Apple 弹簧曲线平滑滑到新位置
  const cardNodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());

  const snapshotPositions = () => {
    const map = new Map<string, number>();
    for (const [id, el] of cardNodesRef.current.entries()) {
      map.set(id, el.getBoundingClientRect().top);
    }
    prevTopsRef.current = map;
  };

  const toggleDone = (id: string) => {
    snapshotPositions();
    updateTasks(tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  };

  const removeTask = (id: string) => {
    snapshotPositions();
    updateTasks(tasks.filter((t) => t.id !== id));
    toast('已删除该条个人待办');
  };

  const addTask = () => {
    const clean = title.trim();
    if (!clean) return;
    const next: WorkTask = {
      id: `wt-${Date.now()}`,
      title: clean,
      time,
      tag: tag.trim() || '工作',
      priority,
      done: false,
      note: note.trim() || undefined,
    };
    updateTasks([next, ...tasks]);
    setTitle('');
    setNote('');
    setAddOpen(false);
    toast('已加入个人日程');
  };

  const shown = useMemo(() => {
    const list = tab === 'open' ? tasks.filter((t) => !t.done) : tab === 'done' ? tasks.filter((t) => t.done) : tasks;
    return [...list].sort((a, b) => Number(a.done) - Number(b.done) || a.time.localeCompare(b.time));
  }, [tasks, tab]);

  useLayoutEffect(() => {
    const prev = prevTopsRef.current;
    if (prev.size === 0) return;
    prevTopsRef.current = new Map();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const moving: Array<{ el: HTMLElement; dy: number }> = [];
    for (const item of shown) {
      const el = cardNodesRef.current.get(item.id);
      const oldTop = prev.get(item.id);
      if (!el || oldTop === undefined) continue;
      const newTop = el.getBoundingClientRect().top;
      const dy = oldTop - newTop;
      if (Math.abs(dy) > 0.5) {
        moving.push({ el, dy });
      }
    }
    if (moving.length === 0) return;

    for (const { el, dy } of moving) {
      el.style.transition = 'none';
      el.style.transform = `translate3d(0, ${dy}px, 0)`;
    }
    // 强制一次 reflow，保证初始倒置位生效
    void moving[0].el.offsetHeight;

    const rafId = window.requestAnimationFrame(() => {
      for (const { el } of moving) {
        el.style.transition = 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease';
        el.style.transform = 'translate3d(0, 0, 0)';
      }
    });

    const timer = window.setTimeout(() => {
      for (const { el } of moving) {
        el.style.transition = '';
        el.style.transform = '';
      }
    }, 460);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
    };
  }, [shown]);

  const openCount = tasks.filter((t) => !t.done).length;
  const doneCount = tasks.length - openCount;

  const menuItems: BillsMenuItem[] = [
    {
      key: 'add',
      label: '新建个人任务',
      icon: <Plus size={17} strokeWidth={2} />,
      onClick: () => setAddOpen(true),
    },
    {
      key: 'write',
      label: '职场写作翻译',
      icon: <PenLine size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => navigate(`${BASE}/work`),
    },
    {
      key: 'notes',
      label: '会议纪要速记',
      icon: <FileText size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work/notes`),
    },
    {
      key: 'vault',
      label: '个人资料库',
      icon: <Briefcase size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work/vault`),
    },
  ];

  return (
    <div className="r-page wk-hub bl-page">
      <BillsHeader title="个人日程待办" right={<BillsGlassMenu items={menuItems} ariaLabel="更多工作助手" />} />

      <div className="r-scroll wk-hub-scroll">
        <div className="wk-priv-row">
          <span className="wk-priv-pill">
            <LockKeyhole size={12} strokeWidth={2} aria-hidden="true" />
            仅本人私有 · 与家庭规划独立
          </span>
          <button type="button" className="wk-add-pill" onClick={() => setAddOpen(true)}>
            <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
            新建任务
          </button>
        </div>

        {/* 苹果番茄专注计时卡 */}
        <section className="wk-focus-card" aria-label="个人专注计时">
          <div className="wk-focus-top">
            <div className="wk-focus-meta">
              <small>{running ? '深度专注中 · 保持心流' : '番茄专注计时'}</small>
              <span className="wk-focus-time">{fmtClock(remain)}</span>
            </div>
            <div className="wk-focus-acts">
              <button
                type="button"
                className="wk-icon-pill is-soft"
                aria-label="重置计时"
                onClick={() => {
                  setRunning(false);
                  setRemain(Number(preset) * 60);
                }}
              >
                <RotateCcw size={16} strokeWidth={2.2} />
              </button>
              <button
                type="button"
                className="wk-icon-pill is-primary"
                aria-label={running ? '暂停专注' : '开始专注'}
                onClick={() => setRunning((v) => !v)}
              >
                {running ? <Pause size={17} strokeWidth={2.2} /> : <Play size={17} strokeWidth={2.2} />}
              </button>
            </div>
          </div>
          <AppleChipGroup<FocusPreset>
            ariaLabel="专注时长"
            variant="track"
            fullWidth
            value={preset}
            options={[
              { value: '15', label: '15 分钟' },
              { value: '25', label: '25 分钟' },
              { value: '45', label: '45 分钟' },
            ]}
            onChange={(next) => {
              setPreset(next);
              setRunning(false);
              setRemain(Number(next) * 60);
            }}
          />
        </section>

        {/* 任务筛选轨道 */}
        <AppleChipGroup<FilterTab>
          ariaLabel="筛选个人待办"
          variant="track"
          fullWidth
          value={tab}
          options={[
            { value: 'all', label: '全部', badge: tasks.length },
            { value: 'open', label: '进行中', badge: openCount || undefined },
            { value: 'done', label: '已完成', badge: doneCount || undefined },
          ]}
          onChange={setTab}
        />

        {/* 任务列表 */}
        <div className="wk-task-list">
          {shown.map((t) => (
            <article
              key={t.id}
              ref={(node) => {
                if (node) cardNodesRef.current.set(t.id, node);
                else cardNodesRef.current.delete(t.id);
              }}
              className={`wk-task-card${t.done ? ' is-done' : ''}`}
            >
              <button
                type="button"
                className={`wk-orb${t.done ? ' is-on' : ''}`}
                aria-pressed={t.done}
                aria-label={t.done ? '取消完成' : '标记完成'}
                onClick={() => toggleDone(t.id)}
              >
                <svg className="wk-orb-svg" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    className="wk-orb-path"
                    d="M3.8 8.3 L6.7 11.2 L12.4 5.1"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <div className="wk-task-body">
                <div className="wk-task-title">{t.title}</div>
                {t.note && <p className="wk-task-note">{t.note}</p>}
                <div className="wk-task-tags">
                  <span className="wk-tag">
                    <Clock size={11} strokeWidth={2.2} aria-hidden="true" />
                    {t.time}
                  </span>
                  <span className="wk-tag">{t.tag}</span>
                  <span className={`wk-tag is-${t.priority}`}>{PRIORITY_LABEL[t.priority]}</span>
                </div>
              </div>
              <button type="button" className="wk-del-btn" aria-label="删除任务" onClick={() => removeTask(t.id)}>
                <Trash2 size={15} strokeWidth={2} />
              </button>
            </article>
          ))}
        </div>
      </div>

      <BillsSheet open={addOpen} title="新建个人任务" subtitle="仅自己可见" onClose={() => setAddOpen(false)}>
        <div className="wk-sheet-form">
          <div className="wk-sheet-field">
            <label htmlFor="wk-t-title">任务内容</label>
            <input
              id="wk-t-title"
              className="wk-input"
              placeholder="例如：15:00 提交 Q2 方案终稿"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="wk-sheet-field">
            <span className="wk-sheet-label">优先级</span>
            <AppleChipGroup<TaskPriority>
              ariaLabel="优先级"
              variant="track"
              fullWidth
              value={priority}
              options={[
                { value: 'high', label: '高优先' },
                { value: 'medium', label: '常规' },
                { value: 'low', label: '低优先' },
              ]}
              onChange={setPriority}
            />
          </div>
          <div className="wk-sheet-field">
            <span className="wk-sheet-label">提醒时间</span>
            <AppleClockTimePicker value={time} onChange={setTime} stepMinutes={15} compact />
          </div>
          <div className="wk-sheet-field">
            <label htmlFor="wk-t-tag">标签（选填）</label>
            <input
              id="wk-t-tag"
              className="wk-input"
              placeholder="会议 / 沟通 / 复盘 / 目标"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          </div>
          <div className="wk-sheet-field">
            <label htmlFor="wk-t-note">备注（选填）</label>
            <textarea
              id="wk-t-note"
              className="wk-textarea"
              rows={2}
              placeholder="补充关键细节或链接…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <button type="button" className="wk-primary-btn" disabled={!title.trim()} onClick={addTask}>
            保存任务
          </button>
        </div>
      </BillsSheet>
    </div>
  );
}
