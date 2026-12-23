import type { ReactNode } from 'react';

export type Tone = 'gray' | 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'teal' | 'pink' | 'brand';
export function Badge({ tone = 'gray', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`badge t-${tone}`}>
      {dot && <i className="dot" />}
      {children}
    </span>
  );
}
