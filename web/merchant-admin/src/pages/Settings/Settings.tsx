import { useState } from 'react';
import { ApiError } from '../../api/client';
import { type NotifyKey, type NotifyState, putNotify } from '../../api/merchant';
import { Card, Field, PageHead, useToast } from '../../components';
import { useSession } from '../../session';
import './settings.css';

const NOTIFY: { key: NotifyKey; label: string; desc: string }[] = [
  { key: 'orders', label: '新订单', desc: '有新的待接单时，后台响一声、震动' },
  { key: 'reviews', label: '差评', desc: '3 星及以下的评价，短信告诉店长和该门店店员' },
  { key: 'report', label: '经营日报', desc: '每天 8 点推前一天的日报（周一周报、1 号月报）短信给店长' },
  { key: 'review', label: '审核结果', desc: '入驻通过 / 驳回短信通知店长' },
];

export default function Settings() {
  const { me, setMe } = useSession();
  const toast = useToast();
  const [notify, setNotify] = useState<NotifyState>(me.user.notify);
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(notify) !== JSON.stringify(me.user.notify);

  const save = () => {
    setBusy(true);
    putNotify(notify).then(
      (next) => {
        setBusy(false);
        setMe({ ...me, user: { ...me.user, notify: next } });
        toast('通知设置已保存');
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '没有保存成功', 'err');
      },
    );
  };

  return (
    <div className="page">
      <PageHead title="通知与账号" sub="通知开关记在这个账号上，换电脑、换手机登录都一样。" />

      <div className="grid-2">
        <Card title="账号">
          <dl className="settings-dl">
            <dt>姓名</dt>
            <dd>{me.user.name || `尾号 ${me.user.phone.slice(-4)}`}</dd>
            <dt>手机号</dt>
            <dd className="mono">{me.user.phone}</dd>
            <dt>角色</dt>
            <dd>{me.user.role_name}</dd>
            <dt>商户</dt>
            <dd>{me.merchant.name}</dd>
            <dt>经营类别</dt>
            <dd>{me.merchant.category}</dd>
            <dt>门店</dt>
            <dd>{me.merchant.store_list.map((s) => s.name).join('、') || '—'}</dd>
          </dl>
        </Card>
        <Card title="我的通知">
          <div className="settings-notify">
            {NOTIFY.map((n) => (
              <label key={n.key} className="settings-row">
                <input
                  type="checkbox"
                  className="switch"
                  checked={notify[n.key]}
                  onChange={(e) => setNotify({ ...notify, [n.key]: e.target.checked })}
                />
                <span>
                  <b>{n.label}</b>
                  <small>{n.desc}</small>
                </span>
              </label>
            ))}
            <button className="btn primary" disabled={busy || !changed} onClick={save}>
              {busy ? '保存中…' : '保存通知设置'}
            </button>
          </div>
        </Card>
      </div>

      <Card title="账号安全">
        <div className="settings-security">
          <p className="muted">
            商户端使用手机号 + 短信验证码登录，不设密码。店员离职请到「门店与员工」里停用账号，停用后马上退出登录。
          </p>
          <Field label="更换登录手机号">
            <p className="muted small">一个手机号只属于一个商户账号；需要更换请联系物业或在手机端重新申请。</p>
          </Field>
        </div>
      </Card>
    </div>
  );
}
