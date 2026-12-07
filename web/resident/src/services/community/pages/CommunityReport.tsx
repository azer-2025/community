import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { NavBar } from '../../../components';
import { reportTarget } from '../v5api';
import '../v5.css';

const REASONS: [string, string][] = [
  ['ad', '广告推销'],
  ['rude', '辱骂攻击'],
  ['fake', '虚假信息'],
  ['privacy', '泄露隐私'],
  ['other', '其他'],
];

/** 举报（D-258）：闲置 / 达人；闲置满 3 次自动下架，达人由物业判断 */
export default function CommunityReport() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const targetType = params.get('type') || 'item';
  const targetId = Number(params.get('id'));
  const [reason, setReason] = useState('fake');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setMsg('');
    try {
      await reportTarget(targetType, targetId, reason);
      setMsg('已提交，物业会处理');
      setTimeout(() => nav(-1), 900);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="举报" />
      <div className="v5-page">
        <div className="v5-card">
          <div className="v5-muted" style={{ marginBottom: 8 }}>
            这条内容有什么问题
          </div>
          {REASONS.map(([k, label]) => (
            <label key={k} className="v5-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--sep)' }}>
              <input type="radio" name="reason" checked={reason === k} onChange={() => setReason(k)} />
              <span style={{ fontSize: 16 }}>{label}</span>
            </label>
          ))}
        </div>
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        <button type="button" className="v5-btn" style={{ width: '100%', height: 46 }} disabled={busy} onClick={submit}>
          {busy ? '正在提交…' : '提交举报'}
        </button>
      </div>
    </>
  );
}
