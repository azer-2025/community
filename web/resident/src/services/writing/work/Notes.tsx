import { Briefcase, CalendarCheck2, Copy, LockKeyhole, PenLine, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../../components';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, polish } from '../api';
import { appendWorkTask, loadWorkNotes, saveWorkNotes, type WorkNote } from './work-store';

function buildStructuredNote(raw: string, polished?: string): WorkNote {
  const lines = (polished || raw)
    .split(/[\n。；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  const title = (lines[0] || '个人工作速记').slice(0, 22);
  const summary = (polished || raw).trim().slice(0, 140);
  const decisions = lines.slice(1, 3);
  const actionLines = lines.filter((l) => /需要|安排|负责|提交|发送|确认|跟进|完成|整理|准备/.test(l)).slice(0, 3);
  const actions = (actionLines.length ? actionLines : [lines[lines.length - 1] || title]).map((text, idx) => ({
    id: `wa-${Date.now()}-${idx}`,
    text: text.slice(0, 48),
    synced: false,
  }));
  return {
    id: `wn-${Date.now()}`,
    title,
    date: '刚刚',
    duration: 'AI 提炼',
    summary,
    decisions: decisions.length ? decisions : ['已提炼核心要点并生成可执行待办'],
    actions,
  };
}

export default function WorkNotes() {
  const navigate = useNavigate();
  const toast = useToast();
  const [notes, setNotes] = useState<WorkNote[]>(loadWorkNotes);
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);

  const persist = (next: WorkNote[]) => {
    setNotes(next);
    saveWorkNotes(next);
  };

  const extract = async () => {
    const clean = raw.trim();
    if (!clean || busy) return;
    setBusy(true);
    let aiText = '';
    try {
      const res = await polish({ text: clean, from_photo: false });
      aiText = res.result || '';
    } catch {
      // 无网络或额度未开时自动降级本地结构化提炼
    } finally {
      const created = buildStructuredNote(clean, aiText);
      persist([created, ...notes]);
      setRaw('');
      setBusy(false);
      toast('已生成结构化纪要与行动项');
    }
  };

  const syncAction = (noteId: string, actId: string, text: string) => {
    appendWorkTask(text, '纪要待办', 'high');
    persist(
      notes.map((n) =>
        n.id === noteId ? { ...n, actions: n.actions.map((a) => (a.id === actId ? { ...a, synced: true } : a)) } : n,
      ),
    );
    toast('已加入「个人日程待办」');
  };

  const copyNote = async (n: WorkNote) => {
    const body = [
      `# ${n.title}（${n.date}）`,
      `核心结论：${n.summary}`,
      `关键决议：\n${n.decisions.map((d) => `- ${d}`).join('\n')}`,
      `待办行动：\n${n.actions.map((a) => `- [ ] ${a.text}`).join('\n')}`,
    ].join('\n\n');
    try {
      await navigator.clipboard.writeText(body);
      toast('已复制整份纪要');
    } catch {
      toast('复制失败，请手动选中复制', 'err');
    }
  };

  const removeNote = (id: string) => {
    persist(notes.filter((n) => n.id !== id));
    toast('已删除该条纪要');
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'schedule',
      label: '个人日程待办',
      icon: <CalendarCheck2 size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work/schedule`),
    },
    {
      key: 'write',
      label: '职场写作翻译',
      icon: <PenLine size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work`),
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
      <BillsHeader title="会议纪要速记" right={<BillsGlassMenu items={menuItems} ariaLabel="更多工作助手" />} />

      <div className="r-scroll wk-hub-scroll">
        <div className="wk-priv-row">
          <span className="wk-priv-pill">
            <LockKeyhole size={12} strokeWidth={2} aria-hidden="true" />
            私有纪要 · 一键转入个人待办
          </span>
        </div>

        {/* 快速提炼卡片 */}
        <section className="wk-compose-card" aria-label="粘贴会议记录提炼">
          <textarea
            className="wk-textarea"
            rows={3}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="粘贴会议记录、语音转写或随手记下的要点，AI 自动提炼结论与行动项…"
          />
          <button
            type="button"
            className="wk-primary-btn"
            disabled={!raw.trim() || busy}
            onClick={() => void extract()}
          >
            <Sparkles size={16} strokeWidth={2.2} />
            {busy ? 'AI 正在提炼要点…' : 'AI 提炼纪要与行动项'}
          </button>
        </section>

        {/* 纪要列表 */}
        {notes.map((n) => (
          <article key={n.id} className="wk-note-card">
            <div className="wk-note-head">
              <div>
                <h3>{n.title}</h3>
                <span className="wk-note-sub">
                  {n.date} · {n.duration}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button type="button" className="wk-mini-btn" onClick={() => void copyNote(n)}>
                  <Copy size={13} strokeWidth={2.1} />
                  复制
                </button>
                <button type="button" className="wk-del-btn" aria-label="删除纪要" onClick={() => removeNote(n.id)}>
                  <Trash2 size={15} strokeWidth={2} />
                </button>
              </div>
            </div>
            <p className="wk-note-sum">{n.summary}</p>
            {n.decisions.length > 0 && (
              <div className="wk-note-sec">
                <b>关键决议</b>
                <ul className="wk-note-bullets">
                  {n.decisions.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </div>
            )}
            {n.actions.length > 0 && (
              <div className="wk-note-sec">
                <b>行动项（可一键加入日程待办）</b>
                {n.actions.map((a) => (
                  <div key={a.id} className="wk-act-row">
                    <span>{a.text}</span>
                    <button
                      type="button"
                      className={`wk-act-btn${a.synced ? ' is-synced' : ''}`}
                      disabled={a.synced}
                      onClick={() => syncAction(n.id, a.id, a.text)}
                    >
                      {a.synced ? '已入待办' : '加待办'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
