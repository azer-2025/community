/** 蓝色圆角方块里的小房子，和物业管理后台同一个标识 */
export default function BrandMark({ lg }: { lg?: boolean }) {
  return (
    <span className={`brand-mark${lg ? ' lg' : ''}`} aria-hidden>
      <svg viewBox="0 0 32 32">
        <path d="M9 21V12l7-5 7 5v9" />
        <rect x="13.5" y="15" width="5" height="6" rx="1" />
      </svg>
    </span>
  );
}
