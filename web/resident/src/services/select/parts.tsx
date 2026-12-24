import { Minus, Plus, X } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect } from 'react';
import { Emoji } from '../../components';

/** 社区优选的小零件：价钱、日期说法、emoji 大图、份数加减、暖色头卡、底部弹层。 */

/** 价钱：整数不带小数，其余两位小数 */
export const yuan = (n: number) => `¥${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** 商品没拍照片时，按分类放一个大头表情，卡片和详情页不至于空白。 */
export function goodEmoji(category: string, name: string): string {
  const text = `${category} ${name}`;
  if (/水果|果|橙|苹果|梨|桃|葡萄|香蕉|西瓜|草莓|樱桃/.test(text)) return '🍎';
  if (/豆干|豆腐|豆制品|香干/.test(text)) return '🥬';
  if (/蔬菜|青菜|菜|藕|萝卜|番茄|黄瓜|土豆|菇|菌/.test(text)) return '🥬';
  if (/鸡蛋|鸭蛋|卤蛋|茶叶蛋|皮蛋|咸蛋/.test(text)) return '🥚';
  if (/面包|蛋糕|点心|烘焙/.test(text)) return '🥐';
  if (/面|粉|包|饼|馒头|早餐|油条|豆皮/.test(text)) return '🍜';
  if (/卤|熟食|肉|鸡|鸭|鱼|虾/.test(text)) return '🍗';
  if (/饮料|茶|奶|咖啡|酒|水/.test(text)) return '🥤';
  if (/零食|糖|坚果|薯片/.test(text)) return '🍪';
  if (/日用|纸|洗衣|清洁/.test(text)) return '🧻';
  return '🛍️';
}

const PARTS = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function parts(d: Date) {
  const p = Object.fromEntries(PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    key: `${p.year}-${p.month.padStart(2, '0')}-${p.day.padStart(2, '0')}`,
    month: p.month,
    day: p.day,
    weekday: p.weekday,
    time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`,
  };
}

/** 北京时间的某天离今天差几天（day 是 2026-11-17 这种） */
function dayDiff(day: string) {
  const today = parts(new Date()).key;
  return Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
}

const NEAR = ['今天', '明天', '后天'];

/** 取货日：「明天 11月17日 周二」 */
export function dayText(day: string) {
  const d = parts(new Date(`${day}T12:00:00+08:00`));
  const n = dayDiff(day);
  const near = n >= 0 && n < 3 ? `${NEAR[n]} ` : n === -1 ? '昨天 ' : '';
  return `${near}${d.month}月${d.day}日 ${d.weekday}`;
}

/** 短的取货日：「明天」「11月17日」 */
export function dayShort(day: string) {
  const n = dayDiff(day);
  if (n >= 0 && n < 3) return NEAR[n];
  const d = parts(new Date(`${day}T12:00:00+08:00`));
  return `${d.month}月${d.day}日`;
}

/** 截单时间：「今晚 22:00」「明晚 22:00」「12月28日 22:00」 */
export function cutoffText(iso: string) {
  const d = parts(new Date(iso));
  const n = dayDiff(d.key);
  const evening = Number(d.time.slice(0, 2)) >= 18;
  if (n === 0) return `${evening ? '今晚' : '今天'} ${d.time}`;
  if (n === 1) return `${evening ? '明晚' : '明天'} ${d.time}`;
  return `${d.month}月${d.day}日 ${d.time}`;
}

/** 日期时间：「11月17日 周二 08:00」 */
export function timeText(iso: string) {
  const d = parts(new Date(iso));
  return `${d.month}月${d.day}日 ${d.weekday} ${d.time}`;
}

/** 日期：「11月15日」 */
export function dateText(day: string) {
  const d = parts(new Date(`${day}T12:00:00+08:00`));
  return `${d.month}月${d.day}日`;
}

/** 离截止还有多久：「还剩 2 天 3 小时」「还剩 40 分钟」「已截止」 */
export function leftText(iso: string) {
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return '已截止';
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `还剩 ${Math.floor(h / 24)} 天${h % 24 ? ` ${h % 24} 小时` : ''}`;
  if (h >= 1) return `还剩 ${h} 小时`;
  return `还剩 ${Math.max(1, Math.round(ms / 60_000))} 分钟`;
}

/** 商品大图：浅色圆角方块里的 emoji */
export function Art({ e, color, size = 72 }: { e: string; color: string; size?: number }) {
  return <Emoji e={e} size={Math.round(size * 0.56)} tile={size} color={color} className="sl-art" />;
}

/** 份数加减 */
export function Stepper({
  value,
  max,
  min = 1,
  onChange,
  small,
}: {
  value: number;
  max: number;
  min?: number;
  onChange: (n: number) => void;
  small?: boolean;
}) {
  return (
    <span className={`sl-step${small ? ' small' : ''}`}>
      <button type="button" aria-label="少一份" disabled={value <= min} onClick={() => onChange(value - 1)}>
        <Minus size={small ? 14 : 16} strokeWidth={2.4} />
      </button>
      <b aria-live="polite">{value}</b>
      <button type="button" aria-label="多一份" disabled={value >= max} onClick={() => onChange(value + 1)}>
        <Plus size={small ? 14 : 16} strokeWidth={2.4} />
      </button>
    </span>
  );
}

/** 暖色头卡：左边标题、一句话和数字，右边几块飘着的 emoji */
export function Hero({
  title,
  sub,
  art,
  children,
  tone = 'warm',
}: {
  title: ReactNode;
  sub: ReactNode;
  art: string[];
  children?: ReactNode;
  tone?: 'warm' | 'green' | 'red' | 'violet';
}) {
  return (
    <section className={`sl-hero ${tone}`}>
      <div className="sl-hero-tx">
        <h2>{title}</h2>
        <p>{sub}</p>
        {children}
      </div>
      <div className="sl-hero-art" aria-hidden>
        {art.map((e, i) => (
          <span key={e} className={`emo a${i + 1}`}>
            {e}
          </span>
        ))}
      </div>
    </section>
  );
}

/** 底部弹层：点暗处或右上角关掉 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点暗处关掉只是顺手；键盘用 Esc、读屏用右上角关闭按钮
    <div className="sl-mask" role="presentation" onClick={onClose}>
      <div
        className="sl-sheet"
        role="dialog"
        aria-modal
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header>
          <h3>{title}</h3>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

/** 进度条：p 是 0～100 */
export function Bar({ p, color }: { p: number; color?: string }) {
  return (
    <span
      className="sl-bar"
      style={{ '--p': `${Math.min(100, p)}%`, ...(color ? { '--c': color } : {}) } as CSSProperties}
    >
      <i />
    </span>
  );
}
