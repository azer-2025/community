import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, useLoad, useToast } from '../../../components';
import { AppleDateTimePicker } from '../../../components/ApplePickers';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, createGroup, getMeta } from '../api';
import { Stepper } from '../parts';

const EMOJIS = ['🛒', '🦀', '🍊', '🍎', '🥟', '🍯', '🌰', '🥩', '🐟', '🥚', '🍰', '🧻'];
const UNITS = ['份', '箱', '斤', '袋', '盒', '对'];

/** 北京时间几天后几点，给 datetime-local 用的「2026-11-18T20:00」 */
function cnLocal(daysLater: number, hour: number) {
  const d = new Date(Date.now() + daysLater * 86_400_000);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
  return `${day}T${String(hour).padStart(2, '0')}:00`;
}

/** 发起接龙：团什么、一份多少钱、几人成团、几点截止、说明；发起人自己接第 1 个。 */
export default function GroupNew() {
  const [meta] = useLoad(getMeta);
  const [emoji, setEmoji] = useState('🛒');
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [unit, setUnit] = useState('份');
  const [target, setTarget] = useState(10);
  const [deadline, setDeadline] = useState(cnLocal(2, 20));
  const [intro, setIntro] = useState('');
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const nav = useNavigate();
  const lim = meta?.limits;

  const submit = async () => {
    setErr('');
    if (!title.trim()) return setErr('写一下团什么东西');
    if (!(Number(price) > 0)) return setErr('写一下一份多少钱');
    setBusy(true);
    try {
      const g = await createGroup({ title, price: Number(price), unit, target, deadline, intro, emoji, qty });
      toast('接龙发起了，转给邻居一起接吧');
      nav(`${BASE}/group/${g.id}`, { replace: true });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="发起接龙" />
      <div className="r-scroll sl-scroll with-bar">
        <section className="sl-card sl-form">
          <span className="sl-label">选个图标</span>
          <div className="sl-emojis">
            {EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={emoji === e}
                className={emoji === e ? 'on' : ''}
                onClick={() => setEmoji(e)}
              >
                <Emoji e={e} size={24} />
              </button>
            ))}
          </div>

          <label className="sl-field">
            <span className="sl-label">团什么</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如：阳澄湖大闸蟹 10 人成团"
              maxLength={lim?.title ?? 30}
            />
          </label>

          <div className="sl-field-row">
            <label className="sl-field">
              <span className="sl-label">一份多少钱（元）</span>
              <input
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                placeholder="68"
              />
            </label>
            <div className="sl-field">
              <span className="sl-label">单位</span>
              <div className="sl-units">
                {UNITS.map((u) => (
                  <button key={u} type="button" className={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>
                    {u}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="sl-field-row">
            <div className="sl-field">
              <span className="sl-label">几人成团</span>
              <Stepper value={target} min={lim?.target_min ?? 2} max={lim?.target_max ?? 100} onChange={setTarget} />
            </div>
            <div className="sl-field">
              <span className="sl-label">我自己接几{unit}</span>
              <Stepper value={qty} max={lim?.join_qty ?? 20} onChange={setQty} />
            </div>
          </div>

          <div className="sl-field">
            <span className="sl-label">截止时间</span>
            <AppleDateTimePicker value={deadline} onChange={setDeadline} ariaLabel="截止时间" />
            <small>
              最早 {lim?.hours_min ?? 1} 小时后，最晚 {lim?.days_max ?? 7} 天内
            </small>
          </div>

          <label className="sl-field">
            <span className="sl-label">说明（选填）</span>
            <textarea
              value={intro}
              onChange={(e) => setIntro(e.target.value)}
              rows={3}
              maxLength={lim?.intro ?? 200}
              placeholder="规格、哪天到、在哪取、怎么付钱"
            />
          </label>
          {err && <p className="sl-err">{err}</p>}
        </section>
        <p className="sl-foot">钱和货由你和接龙的邻居线下对接，平台不收钱</p>
      </div>
      <div className="sl-actbar">
        <Button block loading={busy} onClick={submit}>
          发起接龙
        </Button>
      </div>
    </div>
  );
}
