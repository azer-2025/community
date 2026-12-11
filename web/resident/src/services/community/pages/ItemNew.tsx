// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块行承载点击，与 sq.html 原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { COMMUNITY, uploadPhoto } from '../api';
import { PhotoPicker, type PickedPhoto } from '../ui';
import { createItem } from '../v5api';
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

/** 发闲置（D-279）：图片、描述、价格、发货方式、地址（系统按认证住址自动填） */
export default function ItemNew() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const kind = params.get('kind') === 'house' ? 'house' : 'goods';
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('tool');
  const [desc, setDesc] = useState('');
  const [price, setPrice] = useState('');
  const [delivery, setDelivery] = useState('自提');
  const [layout, setLayout] = useState('');
  const [deposit, setDeposit] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function publish() {
    if (!title.trim()) return setMsg('写个标题，让邻居知道是什么');
    setBusy(true);
    setMsg('');
    try {
      const ids: number[] = [];
      for (const p of photos.slice(0, 3)) {
        try {
          ids.push(await uploadPhoto(COMMUNITY, p.blob));
        } catch {
          // 单张失败不影响发布
        }
      }
      await createItem({
        title: title.trim(),
        category,
        description: [desc.trim(), layout && `户型：${layout}`, deposit && `押付：${deposit}`]
          .filter(Boolean)
          .join('；'),
        price_fen: Math.round(Number(price || 0) * 100),
        photos: ids,
        delivery,
        kind,
        unit: kind === 'house' ? '月' : '次',
      } as never);
      nav('/s/community', { replace: true });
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
        <div className="post-title">{kind === 'house' ? '出租房屋' : '发闲置'}</div>
        <button type="button" className="post-publish" disabled={busy} onClick={publish}>
          {busy ? '发布中…' : '发布'}
        </button>
      </div>

      <div className="post-card">
        <PhotoPicker photos={photos} max={3} onChange={setPhotos} onError={setMsg} />
        <textarea
          className="post-desc"
          rows={4}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="描述一下宝贝的品牌型号、货品来源…"
        />
        <div className="post-ai">✦ AI 帮你写 ›</div>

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
          <span>发货方式</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {['自提', '包邮'].map((k) => (
              <button
                key={k}
                type="button"
                className={delivery === k ? 'chip on' : 'chip'}
                onClick={() => setDelivery(k)}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
        <div className="post-row">
          <span>所在位置</span>
          <span style={{ color: '#9aa0a6', fontSize: 13 }}>按认证住址自动填写 ›</span>
        </div>
      </div>

      {msg && <div className="empty">{msg}</div>}
    </div>
  );
}
