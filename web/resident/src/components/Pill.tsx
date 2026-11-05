import type { ReactNode } from 'react';

/** 状态标签：red 紧急 / 失败、orange 处理中 / 提醒、blue 进行中、green 完成、gray 其他。 */
export function Pill({
  tone = 'gray',
  children,
}: {
  tone?: 'red' | 'orange' | 'blue' | 'green' | 'gray';
  children: ReactNode;
}) {
  return <span className={`r-pill ${tone}`}>{children}</span>;
}
