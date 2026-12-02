import { CheckCircle2, LockKeyhole, Scale, ShieldCheck } from 'lucide-react';
import { type FormEvent, useCallback, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { Button, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useToast } from '../../../components';
import {
  formatVaultTime,
  getVaultRightsRequests,
  type RightsRequestKind,
  submitVaultRightsRequest,
  useVaultLoad,
  VAULT_BASE,
  VAULT_LOGIN_PATH,
} from '../api';

const RIGHTS_KINDS: { key: RightsRequestKind; label: string; hint: string }[] = [
  { key: 'access', label: '查阅副本', hint: '申请核对本户已登记的个人信息目录与处理情况' },
  { key: 'correct', label: '更正补充', hint: '房屋实名信息、亲属关系或历史台账有误需更正' },
  { key: 'revoke', label: '撤回授权', hint: '申请批量撤回历史线下或专项服务授权' },
  { key: 'delete', label: '删除资料', hint: '退租、迁出或停用服务后申请删除留存资料' },
];

const ROLE_MATRIX = [
  {
    role: '本户实名住户',
    allowed: '最小急救胶囊、已解锁机密箱、全链路账本',
    blocked: '其他住户或同房不同住户组资料 100% 隔离',
  },
  {
    role: '跨户授权子女',
    allowed: '仅限长辈主动开启的报平安/吃药进度等分项',
    blocked: '未授药名零展示，机密证件箱不可见',
  },
  {
    role: '危急呼救当班员',
    allowed: '仅限告警激活期只读急救摘要（结案即毁）',
    blocked: '机密证件箱与完整慢病档案 100% 阻断',
  },
  {
    role: '物业工单与管家',
    allowed: '仅报修房号与住户主动提交的工单说明',
    blocked: '病历、用药、急救卡与机密箱全部隔离',
  },
] as const;

function RightsSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="56%" h={22} r={8} />
        <Sk w="94%" h={16} r={6} />
        <Sk w="86%" h={16} r={6} />
      </div>
      <div className="vault-card vault-sk-stack">
        <Sk w="48%" h={22} r={8} />
        <Sk w="100%" h={96} r={12} />
      </div>
    </Skeleton>
  );
}

function RightsWorkspace() {
  const toast = useToast();
  const scopeId = useId();
  const detailId = useId();

  const load = useCallback((signal: AbortSignal) => getVaultRightsRequests(signal), []);
  const { data, error, reload, setData } = useVaultLoad(load);

  const [kind, setKind] = useState<RightsRequestKind>('correct');
  const [targetScope, setTargetScope] = useState('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !targetScope.trim() || !detail.trim()) return;
    setSubmitting(true);
    try {
      const created = await submitVaultRightsRequest({
        kind,
        target_scope: targetScope.trim(),
        detail: detail.trim(),
      });
      setData((cur) => [created, ...(cur ?? [])]);
      setTargetScope('');
      setDetail('');
      toast('个人信息权利申请单已受理，进度将通过站内信回告');
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交失败，请重试', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <RightsSkeleton />;

  const currentMeta = RIGHTS_KINDS.find((k) => k.key === kind) ?? RIGHTS_KINDS[0];

  return (
    <>
      {/* 数据不出院墙承诺卡 */}
      <section className="vault-card vault-trust-hero">
        <div className="vault-title-icon">
          <LockKeyhole size={22} aria-hidden="true" />
          <h2>本社区个人信息保护承诺</h2>
        </div>
        <p>
          1. <strong>数据不出社区院墙</strong>
          ：本户健康摘要、机密证件与相册故事均加密存储于社区本地服务器，识图与简报均锁定院内本地算力；
        </p>
        <p>
          2. <strong>最小够用与即时撤权</strong>：任何跨户共享默认关闭，撤回授权或退租迁出后旧会话与通知链接毫秒级失效。
        </p>
      </section>

      {/* 各角色可见字段对照表 */}
      <section className="vault-card">
        <div className="vault-title-icon">
          <ShieldCheck size={22} aria-hidden="true" />
          <h3>各角色可见字段与硬隔离对照表</h3>
        </div>
        <table className="vault-med-table vault-matrix-table">
          <thead>
            <tr>
              <th scope="col">访问角色</th>
              <th scope="col">允许可见范围</th>
              <th scope="col">硬隔离禁区</th>
            </tr>
          </thead>
          <tbody>
            {ROLE_MATRIX.map((row) => (
              <tr key={row.role}>
                <td>{row.role}</td>
                <td>{row.allowed}</td>
                <td>{row.blocked}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* 在线提交权利请求表单 */}
      <form className="vault-card" onSubmit={submit}>
        <div className="vault-title-icon">
          <Scale size={22} aria-hidden="true" />
          <h3>在线提交权利行使申请</h3>
        </div>
        <p>除页面内可直接自助开关、导出与粉碎外，您也可针对线下台账或特殊档案提交人工协查单。</p>

        <div className="vault-chip-row" role="radiogroup" aria-label="选择权利请求类型">
          {RIGHTS_KINDS.map((k) => {
            const on = kind === k.key;
            return (
              <button
                key={k.key}
                type="button"
                className={`vault-tag-chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => setKind(k.key)}
              >
                {k.label}
              </button>
            );
          })}
        </div>
        <small className="vault-meta-note">{currentMeta.hint}</small>

        <label htmlFor={scopeId} className="vault-field">
          <span>涉及资料或业务范围（必填）</span>
          <input
            id={scopeId}
            type="text"
            maxLength={60}
            placeholder="例如：老人档案紧急联系人电话更正"
            value={targetScope}
            onChange={(e) => setTargetScope(e.target.value)}
            required
          />
        </label>

        <label htmlFor={detailId} className="vault-field">
          <span>申请详情说明（必填）</span>
          <textarea
            id={detailId}
            rows={3}
            maxLength={200}
            placeholder="请简短写明需要查阅、更正或删除的具体事项（请勿填写密码）"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            required
          />
        </label>

        <Button type="submit" block loading={submitting} disabled={!targetScope.trim() || !detail.trim()}>
          <CheckCircle2 size={18} aria-hidden="true" /> 提交权利申请单
        </Button>
      </form>

      {/* 申请办理进度 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <h3>我的权利申请记录</h3>
          <Pill tone={data.length > 0 ? 'blue' : 'gray'}>{data.length} 单</Pill>
        </div>

        {data.length === 0 ? (
          <Empty>
            <b>暂无申请记录</b>
            <p>提交后可在此查看身份核验、受理处理与办结回执状态。</p>
          </Empty>
        ) : (
          <ul className="vault-receipt-list">
            {data.map((req) => (
              <li key={req.id}>
                <div className="vault-head-row">
                  <strong>
                    {req.kind_label} · {req.id}
                  </strong>
                  <Pill tone={req.status === 'done' ? 'green' : req.status === 'need_info' ? 'orange' : 'blue'}>
                    {req.status_label}
                  </Pill>
                </div>
                <p>涉及范围：{req.target_scope}</p>
                <p>申请说明：{req.detail}</p>
                {req.reply_note && <small className="vault-receipt-destroy">受理反馈：{req.reply_note}</small>}
                <small className="vault-meta-note">提交于 {formatVaultTime(req.created_at)}</small>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function RightsPage() {
  return (
    <div className="r-page vault-page">
      <NavBar title="隐私告知与权利受理" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {tokenStore.get() ? (
            <RightsWorkspace />
          ) : (
            <section className="vault-card">
              <Empty>
                <b>请先登录居民账号</b>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/rights`)}`}
              >
                居民登录
              </Link>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
