import { Check, ChevronRight, Search, X } from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../../api/client';
import { houseOptions, type Level, type Option } from '../api';

export interface Picked {
  building: Option;
  unit: Option;
  room: Option;
}

const LEVELS: { level: Level; title: string; empty: string }[] = [
  { level: 'building', title: '选楼栋', empty: '还没有登记楼栋，请联系物业' },
  { level: 'unit', title: '选单元', empty: '这栋楼还没有登记单元' },
  { level: 'room', title: '选房号', empty: '这个单元还没有登记房号' },
];

/**
 * 选房（A3-15）：底部弹出，楼栋 → 单元 → 房号逐级选；上面一排是已选的，点哪一级就回到哪一级重选。
 * 每一级都能输入筛选（房号多时输「05」就只剩 05 开头、带 05 的）；只有一个单元时直接跳到房号。
 */
export function HousePicker({
  open,
  initial,
  onClose,
  onPick,
}: {
  open: boolean;
  initial?: Picked;
  onClose: () => void;
  onPick: (p: Picked) => void;
}) {
  const [building, setBuilding] = useState<Option | undefined>(initial?.building);
  const [unit, setUnit] = useState<Option | undefined>(initial?.unit);
  const [options, setOptions] = useState<Option[]>();
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [tick, setTick] = useState(0);
  const step = !building ? 0 : !unit ? 1 : 2;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void tick; // 点「重试」时 tick 加一，重新加载这一级
    setOptions(undefined);
    setError('');
    setQ('');
    houseOptions(building ? Number(building.id) : undefined, unit ? String(unit.id) : undefined)
      .then((r) => {
        if (!alive) return;
        // 只有一个单元：不用选，直接看房号
        if (r.level === 'unit' && r.options.length === 1) setUnit(r.options[0]);
        else setOptions(r.options);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : '没加载出来，请重试'));
    return () => {
      alive = false;
    };
  }, [open, building, unit, tick]);

  const shown = useMemo(() => {
    const k = q.trim();
    return k ? options?.filter((o) => o.name.includes(k)) : options;
  }, [options, q]);

  const choose = (o: Option) => {
    if (step === 0) setBuilding(o);
    else if (step === 1) setUnit(o);
    else if (building && unit) onPick({ building, unit, room: o });
  };
  const back = (to: number) => {
    if (to <= 0) setBuilding(undefined);
    if (to <= 1) setUnit(undefined);
  };
  const crumbs = [building?.name, unit?.name];

  return (
    <div className={`bd-mask${open ? ' on' : ''}`} onClick={onClose} aria-hidden={!open}>
      <div
        className="bd-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="选择房屋"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="bd-grab" />
        <div className="bd-sheet-head">
          <b>{LEVELS[step].title}</b>
          <button type="button" className="bd-x" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </div>
        <div className="bd-crumbs">
          {LEVELS.map((l, i) => {
            const done = i < step ? crumbs[i] : undefined;
            return (
              <button
                key={l.level}
                type="button"
                className={`bd-crumb${i === step ? ' on' : ''}${done ? ' done' : ''}`}
                disabled={!done}
                onClick={() => back(i)}
              >
                {done ?? l.title.slice(1)}
                {i < 2 && <ChevronRight size={14} className="bd-crumb-sep" />}
              </button>
            );
          })}
        </div>
        <label className="bd-search">
          <Search size={17} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={step === 2 ? '输入房号筛选，如 0502' : step === 1 ? '输入单元号' : '输入楼栋号'}
            inputMode={step === 0 ? 'text' : 'numeric'}
          />
          {q && (
            <button type="button" onClick={() => setQ('')} aria-label="清空">
              <X size={15} />
            </button>
          )}
        </label>
        <div className="bd-opts" key={step}>
          {error ? (
            <div className="bd-opts-msg">
              <p>{error}</p>
              <button type="button" className="r-btn ghost" onClick={() => setTick((t) => t + 1)}>
                重试
              </button>
            </div>
          ) : !shown ? (
            <div className={`bd-grid${step === 2 ? ' rooms' : ''}`}>
              {Array.from({ length: 9 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 加载占位块没有别的标识
                <span key={i} className="bd-opt sk" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <p className="bd-opts-msg">{q ? `没有带「${q.trim()}」的` : LEVELS[step].empty}</p>
          ) : (
            <div className={`bd-grid${step === 2 ? ' rooms' : ''}`}>
              {shown.map((o, i) => {
                const on = step === 2 && initial?.room.id === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    className={`bd-opt${on ? ' on' : ''}`}
                    style={{ '--i': Math.min(i, 16) } as CSSProperties}
                    onClick={() => choose(o)}
                  >
                    {o.name}
                    {on && <Check size={15} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
