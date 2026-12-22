// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块行承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { COMMUNITY, uploadPhoto } from '../api';
import { PhotoPicker, type PickedPhoto } from '../ui';
import { createItem, draftFromText, getItem, polishText, updateItem } from '../v5api';
import '../v5.css';
import '../sq-home.css';

const CATEGORIES: [string, string][] = [
  ['tool', '工具'],
  ['baby', '母婴'],
  ['appliance', '家电'],
  ['book', '图书'],
  ['outdoor', '户外'],
  ['other', '其他'],
];

/** 发闲置 / 出租房屋（D-288）：图片、标题、描述、分类、价格（房屋另含户型与押付）、地址由系统填 */
export default function ItemNew() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { id: editParam } = useParams();
  const editing = Number(editParam) > 0;
  const kind = params.get('kind') === 'house' ? 'house' : 'goods';
  const [editKind, setEditKind] = useState<'goods' | 'house'>(kind);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('tool');
  const [desc, setDesc] = useState('');
  const [price, setPrice] = useState('');
  const [layout, setLayout] = useState('');
  const [deposit, setDeposit] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState('');

  useEffect(() => {
    if (!editing) return;
    getItem(Number(editParam))
      .then((it: { title?: string; category?: string; description?: string; price_fen?: number; kind?: string }) => {
        setTitle(it.title || '');
        setCategory(it.category || 'tool');
        setDesc(it.description || '');
        setPrice(it.price_fen ? String(it.price_fen / 100) : '');
        setEditKind(it.kind === 'house' ? 'house' : 'goods');
      })
      .catch(() => setMsg('没取到这条发布'));
  }, [editing, editParam]);

  async function aiFill() {
    if (!aiText.trim()) return setAiNote('先用一句话说清是什么');
    setAiBusy(true);
    setAiNote('');
    try {
      const r = await draftFromText('item', aiText.trim());
      const f = r.fields as Record<string, unknown>;
      if (typeof f.title === 'string' && f.title) setTitle(String(f.title).slice(0, 40));
      if (typeof f.description === 'string' && f.description) setDesc(String(f.description).slice(0, 400));
      if (typeof f.price_fen === 'number' && f.price_fen > 0) setPrice(String(f.price_fen / 100));
      if (typeof f.category === 'string' && CATEGORIES.some(([k]) => k === f.category)) setCategory(String(f.category));
      setAiNote(r.note || 'AI 填好了，你确认一下');
    } catch (e) {
      setAiNote(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  }

  async function aiPolish() {
    if (!title.trim() && !desc.trim()) return setAiNote('先写点内容再润色');
    setAiBusy(true);
    setAiNote('');
    try {
      const r = await polishText({
        kind: kind === 'house' ? 'house' : 'item',
        title: title.trim(),
        description: desc.trim(),
        text: aiText.trim(),
      });
      setTitle(r.fields.title.slice(0, 40));
      setDesc(r.fields.description.slice(0, 400));
      setAiNote(r.note);
    } catch (e) {
      setAiNote(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  }
  const [msg, setMsg] = useState('');

  async function publish() {
    if (!title.trim()) return setMsg('写个标题，让邻居知道是什么');
    setBusy(true);
    setMsg('');
    try {
      const ids: string[] = [];
      for (const p of photos.slice(0, 3)) {
        try {
          ids.push(String(await uploadPhoto(COMMUNITY, p.blob)));
        } catch {
          // 单张失败不影响发布
        }
      }
      const payload = {
        title: title.trim(),
        category,
        description: [desc.trim(), layout && `户型：${layout}`, deposit && `押付：${deposit}`]
          .filter(Boolean)
          .join('；'),
        price_fen: Math.round(Number(price || 0) * 100),
        delivery: '自提',
        kind: editKind,
        unit: editKind === 'house' ? '月' : '次',
      };
      if (editing) {
        await updateItem(Number(editParam), { ...payload, ...(ids.length ? { photos: ids } : {}) } as never);
        nav('/s/community/items/orders?tab=mine', { replace: true });
      } else {
        await createItem({ ...payload, photos: ids } as never);
        nav('/s/community/items/orders?tab=mine', { replace: true });
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sqx detail" style={{ background: '#f5f6f8' }}>
      <div className="post-head">
        <button type="button" className="post-close" onClick={() => nav(-1)}>
          ✕
        </button>
        <div className="post-title">{editing ? '编辑发布' : kind === 'house' ? '出租房屋' : '发闲置'}</div>
        <button type="button" className="post-publish" disabled={busy} onClick={publish}>
          {busy ? '提交中…' : '提交审核'}
        </button>
      </div>

      <div className="post-card">
        <div className="ai-box">
          <div className="ai-box-title">✦ 一句话交给 AI</div>
          <textarea
            className="ai-input"
            rows={2}
            value={aiText}
            onChange={(e) => setAiText(e.target.value)}
            placeholder={`例如：${kind === 'house' ? '我 3 栋两居室整租，2500 一个月，押一付三，家电齐全' : '九成新电钻，用了两次，30 块自提，带钻头'}`}
          />
          <div className="ai-box-actions">
            <button type="button" className="ai-btn" disabled={aiBusy} onClick={() => void aiFill()}>
              {aiBusy ? '正在整理…' : 'AI 帮我写'}
            </button>
            <button type="button" className="ai-btn ghost" disabled={aiBusy} onClick={() => void aiPolish()}>
              ✦ 润色标题和描述
            </button>
          </div>
          {aiNote && <div className="ai-note">{aiNote}</div>}
        </div>

        <PhotoPicker photos={photos} max={3} onChange={setPhotos} onError={setMsg} />
        <textarea
          className="post-desc"
          rows={4}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="描述一下宝贝的品牌型号、货品来源…"
        />

        <div className="post-row">
          <span>标题</span>
          <input
            className="post-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：九成新电钻"
          />
        </div>
        <div className="post-row">
          <span>分类</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {CATEGORIES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={category === k ? 'chip on' : 'chip'}
                onClick={() => setCategory(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="post-card">
        <div className="post-row">
          <span>{kind === 'house' ? '租金（元/月）' : '价格'}</span>
          <input
            className="post-input price"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder={kind === 'house' ? '¥2500/月' : '¥0.00'}
            inputMode="decimal"
          />
        </div>
        {kind === 'house' && (
          <>
            <div className="post-row">
              <span>户型</span>
              <input
                className="post-input"
                value={layout}
                onChange={(e) => setLayout(e.target.value)}
                placeholder="例如：两居室 89㎡"
              />
            </div>
            <div className="post-row">
              <span>押付</span>
              <input
                className="post-input"
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
                placeholder="例如：押一付三"
              />
            </div>
          </>
        )}
        <div className="post-row">
          <span>所在位置</span>
          <span style={{ color: '#9aa0a6', fontSize: 13 }}>按认证住址自动填写 ›</span>
        </div>
      </div>

      {msg && <div className="empty">{msg}</div>}
    </div>
  );
}
