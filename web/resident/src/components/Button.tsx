import type { ButtonHTMLAttributes } from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** primary 主操作、ghost 次要操作、danger 删除取消类 */
  kind?: 'primary' | 'ghost' | 'danger';
  /** 占满一行（表单底部的主按钮） */
  block?: boolean;
  /** 提交中：禁用并显示转圈，防止连点 */
  loading?: boolean;
};

export function Button({ kind = 'primary', block, loading, disabled, className, children, ...rest }: Props) {
  const cls = ['r-btn', kind, block && 'block', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <span className="r-spinner" />}
      {children}
    </button>
  );
}
