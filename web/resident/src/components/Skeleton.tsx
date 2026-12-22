import type { CSSProperties, ReactNode } from 'react';

/**
 * 骨架屏（每页自己的骨架）：数据还没回来时，按这一页加载完的样子先画出灰块。
 * 用法：在页面里写一个本页专用的骨架组件，外面套 <Skeleton>，里面直接用本页真实内容的布局类名（卡片、宫格、列表行），
 * 把文字、图片、数字换成 <Sk> / <SkText>，区块划分、尺寸、排布顺序和加载完的内容一一对应。
 * 不同页面不共用骨架模板（各页面的真实结构不一样，共用就对不上）。灰块 .sk 的样式在 index.html，首屏也用它。
 *
 * - 慢的时候才出：300ms 后淡入，加载很快时不闪；now 立刻出。
 * - 读屏念「加载中」，里面的灰块不念。
 */
export function Skeleton({
  children,
  className,
  style,
  now,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  now?: boolean;
}) {
  return (
    <div
      className={`r-sk${now ? ' now' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      role="status"
      aria-label="加载中"
    >
      {children}
    </div>
  );
}

/** 一块灰：w、h 照真实内容的尺寸给（数字是 px，也可写 '60%'），r 是圆角（默认胶囊形） */
export function Sk({
  w,
  h,
  r,
  className,
  style,
}: {
  w?: number | string;
  h?: number | string;
  r?: number | string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <i
      aria-hidden
      className={`sk${className ? ` ${className}` : ''}`}
      style={{ width: w, height: h, borderRadius: r, flex: 'none', ...style }}
    />
  );
}

/**
 * 几行字：widths 每行的宽度（和真实文字长短相当，最后一行通常短一些），size 字号对应的灰条高度，gap 行距。
 * 例：标题一行 <SkText widths={['60%']} size={17} />，两行正文 <SkText widths={['92%', '54%']} />
 */
export function SkText({
  widths,
  size = 13,
  gap = 9,
  style,
}: {
  widths: (number | string)[];
  size?: number;
  gap?: number;
  style?: CSSProperties;
}) {
  return (
    <span aria-hidden style={{ display: 'flex', flexDirection: 'column', gap, ...style }}>
      {widths.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条，顺序不变
        <i key={i} className="sk" style={{ width: w, height: size }} />
      ))}
    </span>
  );
}

/** 只转个圈：看大图这类黑底页面、等生成结果这类没有固定版面的地方用（有版面的一律画本页骨架） */
export function Spinner() {
  return (
    <div className="r-state loading" role="status" aria-label="加载中">
      <span className="r-spinner" />
    </div>
  );
}

/** 路由懒加载通用苹果风骨架屏（用于 Stack Suspense fallback，避免切页白屏） */
export function ServiceLazySkeleton() {
  return (
    <div className="r-page r-sk-lazy r-sk" role="status" aria-label="加载中">
      <div className="r-sk-nav" aria-hidden>
        <Sk w={36} h={36} r="50%" />
        <Sk w={84} h={16} />
        <Sk w={36} h={36} r="50%" style={{ opacity: 0.45 }} />
      </div>
      <div className="r-sk-body" aria-hidden>
        <div style={{ padding: '4px 4px 2px' }}>
          <Sk w={132} h={28} r={10} />
        </div>
        <div className="r-sk-card">
          <div className="r-sk-row">
            <Sk w={44} h={44} r={14} />
            <SkText widths={['52%', '76%']} size={13} gap={8} style={{ flex: 1 }} />
          </div>
          <Sk w="100%" h={42} r={14} />
        </div>
        <div className="r-sk-bento">
          <div className="r-sk-card">
            <Sk w={32} h={32} r={10} />
            <SkText widths={['64%', '42%']} size={13} gap={7} />
          </div>
          <div className="r-sk-card">
            <Sk w={32} h={32} r={10} />
            <SkText widths={['58%', '46%']} size={13} gap={7} />
          </div>
        </div>
        <div className="r-sk-card">
          {[0, 1, 2].map((i) => (
            <div key={i} className="r-sk-row">
              <Sk w={36} h={36} r={12} />
              <SkText widths={[i === 1 ? '46%' : '58%', '74%']} size={12} gap={7} style={{ flex: 1 }} />
              <Sk w={18} h={18} r="50%" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
