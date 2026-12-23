import { useState } from 'react';

type Errors<K extends string> = Partial<Record<K, string | false | null | undefined>>;

/**
 * 表单校验（B2-02）：页面算好每一项的错误（没错为空），点「保存」时调用 `check()`。
 * 第一次点保存之前不显示错误，免得刚打开表单就满屏红字；之后边改边更新。
 */
export function useValidation<K extends string>(errors: Errors<K>) {
  const [tried, setTried] = useState(false);
  const ok = !Object.values(errors).some(Boolean);
  return {
    err: (key: K) => (tried ? errors[key] || undefined : undefined),
    check: () => {
      setTried(true);
      return ok;
    },
  };
}

/** 手机号：11 位、1 开头，和后端校验一致 */
export const isMobile = (v: string) => /^1\d{10}$/.test(v);

/** 必填文字：去掉首尾空格后不少于 min 个字时返回错误提示 */
export const needText = (v: string, label: string, min = 1) =>
  v.trim().length < min ? (min > 1 ? `${label}至少 ${min} 个字` : `请填写${label}`) : null;
