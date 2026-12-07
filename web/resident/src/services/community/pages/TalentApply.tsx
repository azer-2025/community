import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { applyTalent } from '../v5api';
import '../v5.css';

const cls = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(' ');

const SKILLS: [string, string][] = [
  ['repair', '水电维修'],
  ['hair', '理发'],
  ['tutor', '家教'],
  ['photo', '摄影'],
  ['pet', '宠物照看'],
  ['housekeeping', '家政收纳'],
  ['other', '其他'],
];

/** 申请成为社区达人（D-249）：提交后待审核 */
export default function TalentApply() {
  const nav = useNavigate();
  const [picked, setPicked] = useState<string[]>([]);
  const [intro, setIntro] = useState('');
  const [price, setPrice] = useState(50);
  const [unit, setUnit] = useState('次');
  const [area, setArea] = useState('');
  const [home, setHome] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  function toggle(k: string) {
    setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  }

  async function submit() {
    setErr('');
    if (picked.length === 0) return setErr('至少选一项技能');
    setBusy(true);
    try {
      await applyTalent({
        skills: picked,
        intro: intro.trim(),
        price_fen: Math.round(price * 100),
        price_unit: unit,
        service_area: area.trim(),
        accepts_home: home,
      });
      nav('/s/community/talents', { replace: true });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="成为达人" />
      <div className="v5-page">
        <div className="v5-card">
          <div className="v5-muted" style={{ marginBottom: 8 }}>
            会什么（可多选）
          </div>
          <div className="v5-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {SKILLS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={cls('v5-btn', !picked.includes(k) && 'ghost')}
                onClick={() => toggle(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <textarea
            className="v5-input"
            rows={3}
            placeholder="介绍一下自己，如「水电维修 20 年，住 3 号楼」"
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
          />
          <div className="v5-row" style={{ gap: 8 }}>
            <span className="v5-muted">参考价</span>
            <input
              className="v5-input"
              type="number"
              min={0}
              value={price}
              onChange={(e) => setPrice(Number(e.target.value))}
              style={{ width: 100 }}
            />
            <select className="v5-input" value={unit} onChange={(e) => setUnit(e.target.value)} style={{ width: 100 }}>
              <option value="次">元/次</option>
              <option value="小时">元/小时</option>
              <option value="天">元/天</option>
            </select>
          </div>
          <input
            className="v5-input"
            placeholder="服务范围，如「1–5 号楼」"
            value={area}
            onChange={(e) => setArea(e.target.value)}
          />
          <label className="v5-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={home} onChange={(e) => setHome(e.target.checked)} />
            <span className="v5-muted">可以上门</span>
          </label>
        </div>
        {err && <div className="v5-card v5-muted">{err}</div>}
        <button type="button" className="v5-btn" style={{ width: '100%', height: 46 }} disabled={busy} onClick={submit}>
          {busy ? '正在提交…' : '提交审核'}
        </button>
      </div>
    </>
  );
}
