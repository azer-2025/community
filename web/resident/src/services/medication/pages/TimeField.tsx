/** 一天第几次的提醒，次数固定、不会增删，用它当 key */
export const SLOT_KEYS = ['t1', 't2', 't3', 't4', 't5', 't6'];

/**
 * 提醒时间：自己显示 24 小时制的「08:00」，上面盖一层透明的原生时间输入，点了用手机自带的时间选择。
 * 原生输入框的显示跟着浏览器语言走（有的显示 08:00 AM、带个时钟图标），宽度也不受控，所以不直接给人看。
 */
export function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="md-time">
      <small>{label}</small>
      <b>{value}</b>
      <input
        type="time"
        value={value}
        aria-label={label}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </label>
  );
}
