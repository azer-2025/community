import type { ReactNode } from 'react';
import { type Application, CATEGORIES } from '../api/merchant';
import { Field } from '../components';

export const EMPTY: Application = {
  name: '',
  credit_code: '',
  contact_name: '',
  category: '',
  store_name: '',
  store_address: '',
  store_hours: '',
};

/** 必填项都填了、信用代码 18 位才让提交；信用代码的校验码对不对由后端算（docs/rules/merchant.md）。 */
export const applicationReady = (a: Application) =>
  !!(a.name.trim() && a.contact_name.trim() && a.category && a.store_name.trim() && a.store_address.trim()) &&
  a.credit_code.trim().length === 18;

/** 入驻资料：商户和第一家门店。申请入驻、待审核和被驳回后改资料都用它。 */
export function ApplicationForm({
  value,
  onChange,
  children,
}: {
  value: Application;
  onChange: (a: Application) => void;
  children?: ReactNode;
}) {
  const set = (k: keyof Application) => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value });
  return (
    <div className="apply-form">
      <h3 className="form-sec">商户</h3>
      <Field label="营业执照上的名称" required>
        <input
          className="input"
          maxLength={60}
          value={value.name}
          onChange={set('name')}
          placeholder="如：汉阳区老街坊早餐店"
        />
      </Field>
      <Field label="统一社会信用代码" required hint="18 位，在营业执照左上角">
        <input
          className="input mono"
          maxLength={18}
          value={value.credit_code}
          onChange={(e) => onChange({ ...value, credit_code: e.target.value.toUpperCase().replace(/\s/g, '') })}
        />
      </Field>
      {/* 选项是一排按钮，不能包在 <label> 里（点标签文字会点到第一个按钮），所以不用 Field */}
      <div className="field">
        <span className="field-label">
          经营类别
          <em className="field-req" title="必填">
            *
          </em>
        </span>
        <div className="chips">
          {CATEGORIES.map((c) => (
            <button
              type="button"
              key={c}
              className={`chip${value.category === c ? ' on' : ''}`}
              aria-pressed={value.category === c}
              onClick={() => onChange({ ...value, category: c })}
            >
              {c}
            </button>
          ))}
        </div>
      </div>
      <Field label="联系人（店长）" required>
        <input className="input" maxLength={40} value={value.contact_name} onChange={set('contact_name')} />
      </Field>
      <h3 className="form-sec">门店</h3>
      <Field label="门店名称" required hint="顾客看到的店名，可以和营业执照不一样">
        <input className="input" maxLength={60} value={value.store_name} onChange={set('store_name')} />
      </Field>
      <Field label="门店地址" required>
        <input
          className="input"
          maxLength={120}
          value={value.store_address}
          onChange={set('store_address')}
          placeholder="如：汉阳澍社区东门对面"
        />
      </Field>
      <Field label="营业时间">
        <input
          className="input"
          maxLength={60}
          value={value.store_hours}
          onChange={set('store_hours')}
          placeholder="如：06:00–13:00"
        />
      </Field>
      {children}
    </div>
  );
}
