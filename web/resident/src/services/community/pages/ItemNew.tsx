import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { COMMUNITY, uploadPhoto } from '../api';
import { PhotoPicker, type PickedPhoto } from '../ui';
import { createItem } from '../v5api';
import '../v5.css';

const cls = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(' ');

const CATEGORIES: [string, string][] = [
  ['tool', '工具'],
  ['baby', '母婴'],
  ['appliance', '家电'],
  ['book', '图书'],
  ['outdoor', '户外'],
  ['other', '其他'],
];

/** 挂一件闲置（D-251）：卖断、不收押金；可以带 3 张照片 */
export default function ItemNew() {
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('tool');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState(0);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr('');
    if (!title.trim()) return setErr('写个名字吧');
    setBusy(true);
    try {
      const ids: number[] = [];
      for (const p of photos) ids.push(await uploadPhoto(COMMUNITY, p.blob));
      await createItem({
        title: title.trim(),
        category,
        description: description.trim(),
        price_fen: Math.round(price * 100),
        photos: ids,
      });
      nav('/s/community/items', { replace: true });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="挂闲置" />
      <div className="v5-page">
        <div className="v5-card">
          <input
            className="v5-input"
            placeholder="东西的名字，如「博世家用电钻」"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <PhotoPicker photos={photos} max={3} onChange={setPhotos} onError={setErr} />
          <div className="v5-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {CATEGORIES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={cls('v5-btn', category !== k && 'ghost')}
                onClick={() => setCategory(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <textarea
            className="v5-input"
            rows={3}
            placeholder="成色、配件、能不能送（可选）"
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
        </div>
        {err && <div className="v5-card v5-muted">{err}</div>}
        <button type="button" className="v5-btn" style={{ width: '100%', height: 46 }} disabled={busy} onClick={submit}>
          {busy ? '正在发布…' : '挂上去'}
        </button>
      </div>
    </>
  );
}
