import { AppleTimePicker } from '../../../components/ApplePickers';

/** 一天第几次的提醒，次数固定、不会增删，用它当 key */
export const SLOT_KEYS = ['t1', 't2', 't3', 't4', 't5', 't6'];

/** 提醒时间：使用统一苹果液态玻璃时间选择器 */
export function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="md-time-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <small style={{ fontSize: 13, color: '#6e6e73', fontWeight: 500 }}>{label}</small>
      <AppleTimePicker value={value} onChange={(v) => v && onChange(v)} ariaLabel={label} />
    </div>
  );
}
