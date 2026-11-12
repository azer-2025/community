import type { Store } from '../api/merchant';

/** 多门店的店长选看哪家（B5-49）：全部门店 + 每一家；只有一家门店时不显示 */
export function StorePicker({
  stores,
  value,
  onChange,
  all = true,
}: {
  stores: Pick<Store, 'id' | 'name'>[];
  value: number | null;
  onChange: (id: number | null) => void;
  /** 有「全部门店」这一项 */
  all?: boolean;
}) {
  if (stores.length < 2) return null;
  const short = (name: string) => name.match(/（(.+)）/)?.[1] ?? name;
  return (
    <div className="dm-chips mc-stores">
      {all && (
        <button className={`dm-chip${value === null ? ' on' : ''}`} onClick={() => onChange(null)}>
          全部门店
        </button>
      )}
      {stores.map((s) => (
        <button key={s.id} className={`dm-chip${value === s.id ? ' on' : ''}`} onClick={() => onChange(s.id)}>
          {short(s.name)}
        </button>
      ))}
    </div>
  );
}
