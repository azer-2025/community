import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { NavBar } from '../../../components';
import { submitReview } from '../v5api';
import '../v5.css';

const TARGET_NAME: Record<string, string> = { item: '这件东西', talent: '这次服务', activity: '这场活动' };

/** 评价（D-256）：1～5 星 + 一句话，一单只能评一次 */
export default function CommunityReview() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const targetType = params.get('type') || 'item';
  const targetId = Number(params.get('id'));
  const [rating, setRating] = useState(5);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setMsg('');
    try {
      await submitReview(targetType, targetId, rating, text);
      nav('/s/community/mine', { replace: true });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="评价" />
      <div className="v5-page">
        <div className="v5-card">
          <div className="v5-muted" style={{ marginBottom: 8 }}>
            给{TARGET_NAME[targetType] || '这次交易'}打几颗星
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`${n} 星`}
                onClick={() => setRating(n)}
                style={{ border: 0, background: 'none', fontSize: 30, lineHeight: 1, padding: 0 }}
              >
                {n <= rating ? '★' : '☆'}
              </button>
            ))}
          </div>
          <textarea
            className="v5-input"
            rows={3}
            placeholder="说一句，帮邻居判断（可不填）"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        <button type="button" className="v5-btn" style={{ width: '100%', height: 46 }} disabled={busy} onClick={submit}>
          {busy ? '正在提交…' : '提交评价'}
        </button>
      </div>
    </>
  );
}
