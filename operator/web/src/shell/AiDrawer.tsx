import {
  ArrowUp,
  ClipboardCheck,
  FileBarChart,
  ListChecks,
  Megaphone,
  MessagesSquare,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';

type Skill = 'search' | 'check' | 'prompt' | 'qa' | 'notice' | 'inspection' | 'report' | 'digest';

/** 技能：要不要输入内容、输入框提示、例子 */
const SKILLS: { key: Skill; name: string; desc: string; icon: typeof Search; input: boolean; placeholder: string }[] = [
  {
    key: 'search',
    name: '快速检索',
    desc: '查工单、智能体反馈、知识库内容',
    icon: Search,
    input: true,
    placeholder: '要查什么？比如「高龄津贴」「报修小助手 投诉」',
  },
  {
    key: 'check',
    name: '辅助质检',
    desc: '粘贴 AI 回答，查风险和政策口径',
    icon: ShieldCheck,
    input: true,
    placeholder: '把要检查的 AI 回答粘贴进来',
  },
  {
    key: 'prompt',
    name: '写提示词',
    desc: '按场景生成系统提示词草稿',
    icon: PenLine,
    input: true,
    placeholder: '说一下场景和要做的事，比如「养老问询，帮老人预约助浴」',
  },
  {
    key: 'qa',
    name: '生成标准问答',
    desc: '从知识库文件提炼问答对',
    icon: MessagesSquare,
    input: true,
    placeholder: '主题，比如「装修管理」「高龄津贴」',
  },
  {
    key: 'notice',
    name: '写通知文案',
    desc: '按要点写通知，提示缺的信息',
    icon: Megaphone,
    input: true,
    placeholder: '通知要点：什么事、时间、范围',
  },
  {
    key: 'inspection',
    name: '巡检小结',
    desc: '汇总近 7 天抽检复核结果',
    icon: ClipboardCheck,
    input: false,
    placeholder: '',
  },
  { key: 'report', name: '写汇报', desc: '按近 7 天数据写运营周报', icon: FileBarChart, input: false, placeholder: '' },
  {
    key: 'digest',
    name: '反馈归纳',
    desc: '把待处理反馈归成迭代需求',
    icon: ListChecks,
    input: false,
    placeholder: '',
  },
];

interface Msg {
  id: number;
  from: 'me' | 'ai';
  skill: Skill;
  text: string;
  links?: { label: string; to: string }[];
  mode?: string;
  err?: boolean;
  pending?: boolean;
}

/** 运营 AI 助手：后台右侧推送式抽屉，打开占屏幕一半，页面跟着变窄。一直挂着，关掉再开对话还在。 */
export default function AiDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [skill, setSkill] = useState<Skill>('search');
  const [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const busy = msgs.some((m) => m.pending);
  const cur = SKILLS.find((s) => s.key === skill)!;

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 新消息到了滚到底
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [msgs]);

  const ask = async (sk: Skill, raw: string) => {
    const def = SKILLS.find((s) => s.key === sk)!;
    const q = raw.trim();
    if (def.input && !q) {
      setSkill(sk);
      input.current?.focus();
      return;
    }
    const id = nextId.current;
    nextId.current += 2;
    setMsgs((m) => [
      ...m,
      { id, from: 'me', skill: sk, text: q || def.name },
      { id: id + 1, from: 'ai', skill: sk, text: '', pending: true },
    ]);
    setText('');
    try {
      const r = await api<{ reply: string; links: { label: string; to: string }[]; mode: string }>('/api/assistant', {
        method: 'POST',
        json: { skill: sk, text: q },
      });
      setMsgs((m) =>
        m.map((x) => (x.id === id + 1 ? { ...x, text: r.reply, links: r.links, mode: r.mode, pending: false } : x)),
      );
    } catch (e) {
      setMsgs((m) =>
        m.map((x) =>
          x.id === id + 1 ? { ...x, text: e instanceof Error ? e.message : '出错了', err: true, pending: false } : x,
        ),
      );
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) ask(skill, text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) ask(skill, text);
    }
  };

  return (
    <aside
      id="ai-drawer"
      className={`ai-drawer${open ? ' open' : ''}`}
      aria-label="运营 AI 助手"
      inert={!open}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="ai-panel">
        <header className="ai-head">
          <span className="ai-mark sm" aria-hidden>
            <Sparkles size={14} />
          </span>
          <strong>运营 AI 助手</strong>
          <span className="ai-tag">检索 + 规则</span>
          <span className="grow" />
          <button
            className="icon-btn"
            title="新对话"
            aria-label="新对话"
            disabled={!msgs.length || busy}
            onClick={() => setMsgs([])}
          >
            <SquarePen size={16} />
          </button>
          <button className="icon-btn" title="关闭（Esc）" aria-label="关闭 AI 助手" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="ai-body" ref={list}>
          {msgs.length === 0 ? (
            <div className="ai-welcome">
              <span className="ai-mark lg" aria-hidden>
                <Sparkles size={28} strokeWidth={1.8} />
              </span>
              <h2>今天要处理什么？</h2>
              <p>查数据、质检回答、写文案、归纳反馈，都可以在这里做</p>
              <div className="ai-skills">
                {SKILLS.map((s) => (
                  <button
                    key={s.key}
                    className="ai-skill"
                    onClick={() => {
                      if (!s.input) {
                        ask(s.key, '');
                        return;
                      }
                      setSkill(s.key);
                      input.current?.focus();
                    }}
                  >
                    <s.icon size={17} />
                    <div>
                      <b>{s.name}</b>
                      <span>{s.desc}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="ai-msgs" aria-live="polite">
              {msgs.map((m) =>
                m.from === 'me' ? (
                  <div key={m.id} className="ai-msg me">
                    <div className="bubble">
                      <small>{SKILLS.find((s) => s.key === m.skill)?.name}</small>
                      <p>{m.text}</p>
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="ai-msg ai">
                    <span className="ai-mark sm" aria-hidden>
                      <Sparkles size={13} />
                    </span>
                    <div className={`bubble${m.err ? ' err' : ''}`}>
                      {m.pending ? (
                        <span className="ai-typing" role="status" aria-label="正在处理">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        <>
                          <p>{m.text}</p>
                          {(m.links?.length || m.mode) && (
                            <div className="ai-meta">
                              {m.links?.map((l) => (
                                <button key={l.to + l.label} className="btn sm" onClick={() => navigate(l.to)}>
                                  {l.label}
                                </button>
                              ))}
                              {m.mode && (
                                <span className="tag dim">
                                  {m.mode === 'model' ? '模型生成' : '按数据和规则生成，未接模型'}
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
        <form className="ai-compose" onSubmit={submit}>
          <textarea
            ref={input}
            rows={1}
            value={text}
            placeholder={cur.input ? cur.placeholder : `「${cur.name}」不用输入，直接点发送`}
            aria-label="给运营 AI 助手发消息"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          <div className="ai-compose-bar">
            <select
              className="select"
              aria-label="选择技能"
              value={skill}
              onChange={(e) => setSkill(e.target.value as Skill)}
            >
              {SKILLS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
            <span className="muted small">Enter 发送 · Shift+Enter 换行</span>
            <button type="submit" className="ai-send" disabled={busy || (cur.input && !text.trim())} aria-label="发送">
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          </div>
        </form>
      </div>
    </aside>
  );
}
