import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { createItem, type DraftResult, draftFromText } from '../v5api';
import '../v5.css';

const CATEGORIES: [string, string][] = [
  ['tool', '工具'],
  ['baby', '母婴'],
  ['appliance', '家电'],
  ['book', '图书'],
  ['outdoor', '户外'],
  ['other', '其他'],
];

const SAMPLE = '我家有个电钻，八成新，50 块卖了，3 号楼';

/** 一句话发布闲置（D-259）：AI 只填表，居民确认后自己发 */
export default function AiDraft() {
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<DraftResult | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('tool');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState(0);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function parse() {
    setMsg('');
    setBusy(true);
    try {
      const r = await draftFromText('item', text.trim());
      setDraft(r);
      setTitle(String(r.fields.title ?? ''));
      setDescription(String(r.fields.description ?? ''));
      setCategory(String(r.fields.category ?? 'other'));
      setPrice(Math.round(Number(r.fields.price_fen ?? 0) / 100));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setMsg('');
    setBusy(true);
    try {
      await createItem({
        title: title.trim(),
        category,
        description: description.trim(),
        price_fen: Math.round(price * 100),
        photos: [],
      });
      nav('/s/community/items', { replace: true });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="说一句就能发" />
      <div className="v5-page">
        <div className="v5-card">
          <textarea
            className="v5-input"
            rows={3}
            placeholder={SAMPLE}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="v5-btn"
            style={{ width: '100%' }}
            disabled={busy || !text.trim()}
            onClick={parse}
          >
            {busy ? '正在理解…' : '帮我填'}
          </button>
        </div>

        {draft && (
          <div className="v5-card">
            <div className="v5-muted" style={{ marginBottom: 8 }}>
              {draft.note}（{draft.source === 'ai' ? 'AI 解析' : '按关键词填'}）
            </div>
            <input className="v5-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题" />
            <div className="v5-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {CATEGORIES.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={'v5-btn' + (category === k ? '' : ' ghost')}
                  onClick={() => setCategory(k)}
                >
                  {label}
                </button>
              ))}
            </div>
            <textarea
              className="v5-input"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className="v5-row" style={{ gap: 8 }}>
              <span className="v5-muted">一口价</span>
              <input
                className="v5-input"
                type="number"
                min={0}
                value={price}
                onChange={(e) => setPrice(Number(e.target.value))}
                style={{ width: 100 }}
              />
              <span className="v5-muted">元，0 = 免费送</span>
            </div>
            {msg && (
              <div className="v5-muted" style={{ marginTop: 8 }}>
                {msg}
              </div>
            )}
            <button
              type="button"
              className="v5-btn"
              style={{ width: '100%', height: 44, marginTop: 10 }}
              disabled={busy}
              onClick={publish}
            >
              确认发布
            </button>
          </div>
        )}
        {!draft && msg && <div className="v5-card v5-muted">{msg}</div>}
      </div>
    </>
  );
}
