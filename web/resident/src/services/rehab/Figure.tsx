import type { Pose } from './api';

/** 动作示意：按姿势画一个简笔小人（躺、坐、站、跪撑、手部），不放真人照片。 */
export function Figure({ pose, size = 120 }: { pose: Pose; size?: number }) {
  return (
    <svg
      className={`rh-fig ${pose}`}
      viewBox="0 0 120 80"
      width={size}
      height={(size * 2) / 3}
      role="img"
      aria-label="动作示意图"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {pose === 'lying' && (
        <>
          <line className="rh-fig-ground" x1="6" y1="64" x2="114" y2="64" />
          <circle cx="18" cy="52" r="7" />
          <path d="M26 54 H70" />
          <path d="M70 54 L86 40 L104 56" />
          <path d="M38 54 L52 46 L62 52" />
        </>
      )}
      {pose === 'sitting' && (
        <>
          <path className="rh-fig-ground" d="M40 52 H82 M44 52 V76 M78 52 V76 M40 52 V24" />
          <circle cx="50" cy="14" r="7" />
          <path d="M50 22 V50" />
          <path d="M50 50 H80 L82 74" />
          <path d="M50 30 L64 42 L74 40" />
        </>
      )}
      {pose === 'standing' && (
        <>
          <line className="rh-fig-ground" x1="30" y1="76" x2="90" y2="76" />
          <circle cx="60" cy="12" r="7" />
          <path d="M60 20 V48" />
          <path d="M60 48 L50 74 M60 48 L70 74" />
          <path d="M60 28 L44 42 M60 28 L76 42" />
        </>
      )}
      {pose === 'kneeling' && (
        <>
          <line className="rh-fig-ground" x1="10" y1="66" x2="112" y2="66" />
          <circle cx="22" cy="30" r="7" />
          <path d="M30 34 H78" />
          <path d="M36 34 V64" />
          <path d="M78 34 L78 64 L104 64" />
        </>
      )}
      {pose === 'hand' && (
        <>
          <path d="M44 72 V44 Q44 38 50 38 H72 Q78 38 78 44 V72" />
          <path d="M50 38 V14 M58 38 V8 M66 38 V10 M74 40 V18" />
          <path d="M44 52 L30 40" />
        </>
      )}
    </svg>
  );
}
