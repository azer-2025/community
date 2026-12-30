import { CalendarCheck2, Copy, FileText, LockKeyhole, PenLine, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup, useToast } from '../../../components';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../../bills/BillsUi';
import { BASE } from '../api';
import { loadWorkDocs, saveWorkDocs, type VaultCategory, type WorkDoc } from './work-store';

type CatFilter = '全部' | VaultCategory;

export default function WorkVault() {
  const navigate = useNavigate();
  const toast = useToast();
  const [docs, setDocs] = useState<WorkDoc[]>(loadWorkDocs);
  const [cat, setCat] = useState<CatFilter>('全部');
  const [query, setQuery] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [newCat, setNewCat] = useState<VaultCategory>('模板');
  const [content, setContent] = useState('');

  const persist = (next: WorkDoc[]) => {
    setDocs(next);
    saveWorkDocs(next);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs
      .filter((d) => {
        if (cat !== '全部' && d.category !== cat) return false;
        if (q && !`${d.title} ${d.content}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [docs, cat, query]);

  const togglePin = (id: string) => {
    persist(docs.map((d) => (d.id === id ? { ...d, pinned: !d.pinned } : d)));
  };

  const removeDoc = (id: string) => {
    persist(docs.filter((d) => d.id !== id));
    toast('已删除资料');
  };

  const copyDoc = async (d: WorkDoc) => {
    try {
      await navigator.clipboard.writeText(`${d.title}\n\n${d.content}`);
      toast('已复制内容到剪贴板');
    } catch {
      toast('复制失败，请手动选中复制', 'err');
    }
  };

  const addDoc = () => {
    if (!title.trim() || !content.trim()) return;
    const next: WorkDoc = {
      id: `wd-${Date.now()}`,
      title: title.trim(),
      category: newCat,
      content: content.trim(),
      updatedAt: '刚刚',
      pinned: false,
    };
    persist([next, ...docs]);
    setTitle('');
    setContent('');
    setAddOpen(false);
    toast('已存入个人资料库');
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'add',
      label: '新建资料 / 模板',
      icon: <Plus size={17} strokeWidth={2} />,
      onClick: () => setAddOpen(true),
    },
    {
      key: 'schedule',
      label: '个人日程待办',
      icon: <CalendarCheck2 size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => navigate(`${BASE}/work/schedule`),
    },
    {
      key: 'write',
      label: '职场写作翻译',
      icon: <PenLine size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work`),
    },
    {
      key: 'notes',
      label: '会议纪要速记',
      icon: <FileText size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/work/notes`),
    },
  ];

  return (
    <div className="r-page wk-hub bl-page">
      <BillsHeader title="个人资料库" right={<BillsGlassMenu items={menuItems} ariaLabel="更多工作助手" />} />

      <div className="r-scroll wk-hub-scroll">
        <div className="wk-priv-row">
          <span className="wk-priv-pill">
            <LockKeyhole size={12} strokeWidth={2} aria-hidden="true" />
            个人模板与私有备忘
          </span>
          <button type="button" className="wk-add-pill" onClick={() => setAddOpen(true)}>
            <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
            新建资料
          </button>
        </div>

        <div className="wk-search">
          <Search size={16} strokeWidth={2.1} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模板、项目备忘或清单…"
            aria-label="搜索个人资料"
          />
          {query && (
            <button type="button" className="wk-del-btn" aria-label="清空" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </div>

        <AppleChipGroup<CatFilter>
          ariaLabel="资料分类"
          variant="chips"
          layout="scroll"
          value={cat}
          options={['全部', '模板', '项目', '清单', '灵感']}
          onChange={setCat}
        />

        {filtered.map((d) => (
          <article key={d.id} className="wk-doc-card">
            <div className="wk-doc-head">
              <div>
                <h3>{d.title}</h3>
                <span className="wk-note-sub">
                  {d.category} · 更新于 {d.updatedAt}
                </span>
              </div>
              <button
                type="button"
                className="wk-mini-btn"
                aria-pressed={Boolean(d.pinned)}
                onClick={() => togglePin(d.id)}
              >
                <Pin size={12} strokeWidth={2.2} fill={d.pinned ? 'currentColor' : 'none'} />
                {d.pinned ? '已置顶' : '置顶'}
              </button>
            </div>
            <pre className="wk-doc-pre">{d.content}</pre>
            <div className="wk-doc-foot">
              <button type="button" className="wk-mini-btn" onClick={() => void copyDoc(d)}>
                <Copy size={13} strokeWidth={2.1} />
                一键复制
              </button>
              <button type="button" className="wk-del-btn" aria-label="删除资料" onClick={() => removeDoc(d.id)}>
                <Trash2 size={15} strokeWidth={2} />
              </button>
            </div>
          </article>
        ))}
      </div>

      <BillsSheet open={addOpen} title="新建个人资料" subtitle="仅本地与本人可见" onClose={() => setAddOpen(false)}>
        <div className="wk-sheet-form">
          <div className="wk-sheet-field">
            <label htmlFor="wk-d-title">标题</label>
            <input
              id="wk-d-title"
              className="wk-input"
              placeholder="例如：月度复盘汇报模板"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="wk-sheet-field">
            <span className="wk-sheet-label">分类</span>
            <AppleChipGroup<VaultCategory>
              ariaLabel="资料分类"
              variant="track"
              fullWidth
              value={newCat}
              options={['模板', '项目', '清单', '灵感']}
              onChange={setNewCat}
            />
          </div>
          <div className="wk-sheet-field">
            <label htmlFor="wk-d-content">正文内容</label>
            <textarea
              id="wk-d-content"
              className="wk-textarea"
              rows={5}
              placeholder="写下常用模板、项目要点或自查清单…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </div>
          <button type="button" className="wk-primary-btn" disabled={!title.trim() || !content.trim()} onClick={addDoc}>
            存入资料库
          </button>
        </div>
      </BillsSheet>
    </div>
  );
}
