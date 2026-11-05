import { useState } from 'react';
import { passwordProblem, usePasswordRule } from '../api/auth';
import { api } from '../api/client';
import { Field, Modal, useToast, useValidation } from '../components';

/** 左下角「修改密码」：自己改自己的密码（规则见 docs/rules/staff.md） */
export default function ChangePassword({ onClose }: { onClose: () => void }) {
  const rule = usePasswordRule();
  const toast = useToast();
  const [f, setF] = useState({ old: '', next: '', again: '' });
  const [busy, setBusy] = useState(false);
  const v = useValidation({
    old: !f.old && '请输入原密码',
    next: passwordProblem(f.next, rule, '新密码') ?? (f.next === f.old && '新密码不能和原密码相同'),
    again: f.again !== f.next && '两次输入的新密码不一样',
  });
  const submit = async () => {
    if (!v.check()) return;
    setBusy(true);
    try {
      await api('/api/auth/password', { method: 'POST', json: { old_password: f.old, new_password: f.next } });
      toast('密码已修改，下次登录请用新密码');
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="修改密码"
      onClose={onClose}
      width={420}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy} onClick={submit}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <Field label="原密码" required error={v.err('old')}>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          value={f.old}
          onChange={(e) => setF({ ...f, old: e.target.value })}
          autoFocus
        />
      </Field>
      <Field label="新密码" required error={v.err('next')} hint={rule?.text}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={f.next}
          onChange={(e) => setF({ ...f, next: e.target.value })}
        />
      </Field>
      <Field label="再输一次新密码" required error={v.err('again')}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={f.again}
          onChange={(e) => setF({ ...f, again: e.target.value })}
        />
      </Field>
    </Modal>
  );
}
