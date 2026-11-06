import type { ReactNode } from 'react';

/**
 * 表单的一项：标题、输入控件、说明。
 * `required` 在标题后加红色星号；`error` 有值时在控件下方显示红字，替换说明（B2-02）。
 */
export function Field({
  label,
  hint,
  error,
  required,
  children,
  wide,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | false | null;
  required?: boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: 输入控件由调用方作为 children 传入，包在 label 里
    <label className={`field${wide ? ' wide' : ''}${error ? ' has-error' : ''}`}>
      <span className="field-label">
        {label}
        {required && (
          <em className="field-req" title="必填">
            *
          </em>
        )}
      </span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
