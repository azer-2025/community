import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  LockKeyhole,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import {
  Button,
  Empty,
  ErrorState,
  extractPilotInfo,
  NavBar,
  Pill,
  PilotNotice,
  Sk,
  Skeleton,
  useToast,
} from '../../../components';
import {
  agreeVaultConsent,
  BLOOD_TYPES,
  formatVaultTime,
  getVaultCapsule,
  getVaultReceipts,
  revokeVaultConsent,
  saveVaultCapsule,
  useVaultLoad,
  VAULT_BASE,
  VAULT_LOGIN_PATH,
  type VaultAccessReceipt,
  type VaultCapsulePayload,
  type VaultCapsuleView,
} from '../api';
import { type AdoptedDraftFields, OcrDraftSheet } from '../OcrDraftSheet';

const COMMON_ALLERGIES = ['青霉素', '头孢类', '磺胺类', '阿司匹林', '碘造影剂', '花粉/海鲜'] as const;
const COMMON_IMPLANTS = ['心脏起搏器（禁强磁）', '冠脉支架', '人工关节', '助听器/耳蜗'] as const;
const COMMON_CONDITIONS = ['高血压', '2型糖尿病', '冠心病', '房颤/在服抗凝药', '支气管哮喘', '脑卒中史'] as const;

function emptyPayload(): VaultCapsulePayload {
  return {
    blood_type: '',
    allergies: [],
    no_known_allergy: false,
    conditions: [],
    implants: [],
    emergency_med_location: '',
    include_active_medications: true,
    allow_auto_break_glass: false,
    entry_guide: '',
    emergency_contact: { name: '', relation: '', phone: '' },
    source: 'manual',
  };
}

function CapsuleSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="55%" h={24} r={8} />
        <Sk w="92%" h={18} r={6} />
        <div className="vault-blood-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Sk key={i} w="100%" h={48} r={12} />
          ))}
        </div>
      </div>
      <div className="vault-card vault-sk-stack">
        <Sk w="48%" h={22} r={8} />
        <Sk w="100%" h={52} r={12} />
        <Sk w="100%" h={52} r={12} />
      </div>
    </Skeleton>
  );
}

/** FE-26：应急调阅回执列表组件（在急救胶囊底部与独立回执页复用） */
export function ReceiptsSection({ receipts }: { receipts: VaultAccessReceipt[] }) {
  return (
    <section className="vault-card" aria-label="急救卡应急调阅回执">
      <div className="vault-head-row">
        <div className="vault-title-icon">
          <ClipboardCheck size={22} aria-hidden="true" />
          <h3>急救卡调阅回执</h3>
        </div>
        <Pill tone={receipts.length > 0 ? 'blue' : 'gray'}>
          {receipts.length > 0 ? `${receipts.length} 次` : '0 次'}
        </Pill>
      </div>
      <p>每一次危急呼救触发的应急查看均自动留痕，告警结案或满 2 小时即刻熔断销毁。</p>

      {receipts.length === 0 ? (
        <Empty>
          <b>暂无应急调阅记录</b>
          <p>您的急救胶囊尚未被任何人员应急调阅过。</p>
        </Empty>
      ) : (
        <ul className="vault-receipt-list">
          {receipts.map((r) => (
            <li key={r.id || `${r.alert_id}-${r.viewed_at}`}>
              <div className="vault-head-row">
                <strong>
                  {r.alert_kind_name}（告警 #{r.alert_id}）
                </strong>
                <Pill tone={r.destroyed_at ? 'gray' : 'orange'}>{r.destroyed_at ? '已自动销毁' : '限时生效中'}</Pill>
              </div>
              <p>
                调阅人：{r.viewer_name} · 授权通道：{r.channel_label}
              </p>
              <p>调阅时间：{formatVaultTime(r.viewed_at)}</p>
              {r.approved_fields.length > 0 && (
                <div className="vault-chip-row">
                  {r.approved_fields.map((f) => (
                    <span key={f} className="vault-mini-tag">
                      获准字段：{f}
                    </span>
                  ))}
                </div>
              )}
              <small className="vault-receipt-destroy">
                {r.destroyed_at ? `${formatVaultTime(r.destroyed_at)} 已销毁 · ${r.destroy_reason}` : r.destroy_reason}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** FE-20：健康信息单独同意书适老大字引导卡 */
function HealthConsentCard({
  houseLabel,
  onAgreed,
}: {
  houseLabel: string;
  onAgreed: (next: VaultCapsuleView) => void;
}) {
  const toast = useToast();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!checked || busy) return;
    setBusy(true);
    try {
      const next = await agreeVaultConsent();
      toast('已签署健康信息单独同意书');
      onAgreed(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交同意失败，请重试', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="vault-card vault-consent-card">
      <div className="vault-title-icon">
        <LockKeyhole size={24} aria-hidden="true" />
        <h2>最小急救卡 · 健康信息单独同意书</h2>
      </div>
      <p className="vault-consent-lead">
        为了在突发呼救或跌倒时争取黄金救援时间，请为 <strong>{houseLabel}</strong> 阅读并确认以下四条隐私承诺：
      </p>

      <ol className="vault-consent-points">
        <li>
          <strong>一户一密存于社区本地加密库</strong>
          <span>血型、过敏史等敏感健康信息经本户独立密钥加密落库，绝不上传公网云端或用于任何商业推荐。</span>
        </li>
        <li>
          <strong>平时零可见，仅危急告警按规调阅</strong>
          <span>
            物业日常无法查看；仅在激活「一键呼救 / 跌倒告警」且经家属授权（或本人开启预授权升级）后生成限时只读摘要。
          </span>
        </li>
        <li>
          <strong>应急摘要不替代 120 现场医嘱</strong>
          <span>现场救治与用药必须以到场 120 急救医护当面核实为准；告警结案或满 2 小时链接自动销毁。</span>
        </li>
        <li>
          <strong>随时可一键撤回并物理清空</strong>
          <span>您可随时撤回同意，系统将立即清空已存急救密文并作废所有在途应急链接。</span>
        </li>
      </ol>

      <label className="vault-consent-check">
        <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />
        <span>我已清楚了解上述规则，单独同意在本社区加密保存最小急救信息</span>
      </label>

      <Button block loading={busy} disabled={!checked} onClick={() => void submit()}>
        同意并解锁急救卡编辑
      </Button>
    </section>
  );
}

/** FE-21：成员急救与入户胶囊编辑页主体 */
function CapsuleEditor({
  view,
  selectedMember,
  onSelectMember,
  onUpdated,
}: {
  view: VaultCapsuleView;
  selectedMember: number | undefined;
  onSelectMember: (id: number) => void;
  onUpdated: (next: VaultCapsuleView) => void;
}) {
  const toast = useToast();
  const customAllergyId = useId();
  const customConditionId = useId();
  const medLocId = useId();
  const entryGuideId = useId();
  const contactNameId = useId();
  const contactRelId = useId();
  const contactPhoneId = useId();

  const [form, setForm] = useState<VaultCapsulePayload>(() => view.capsule ?? emptyPayload());
  const [customAllergy, setCustomAllergy] = useState('');
  const [customCondition, setCustomCondition] = useState('');
  const [ocrOpen, setOcrOpen] = useState(false);
  const [draftUnsaved, setDraftUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    setForm(view.capsule ?? emptyPayload());
    setDraftUnsaved(false);
  }, [view.capsule]);

  const toggleItem = (list: string[], item: string) =>
    list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

  const addCustomAllergy = () => {
    const v = customAllergy.trim();
    if (!v) return;
    setForm((cur) => ({
      ...cur,
      no_known_allergy: false,
      allergies: cur.allergies.includes(v) ? cur.allergies : [...cur.allergies, v],
    }));
    setCustomAllergy('');
  };

  const addCustomCondition = () => {
    const v = customCondition.trim();
    if (!v) return;
    setForm((cur) => ({
      ...cur,
      conditions: cur.conditions.includes(v) ? cur.conditions : [...cur.conditions, v],
    }));
    setCustomCondition('');
  };

  const handleAdoptDraft = (adopted: AdoptedDraftFields) => {
    setForm((cur) => ({
      ...cur,
      ...(adopted.blood_type !== undefined ? { blood_type: adopted.blood_type } : {}),
      ...(adopted.allergies !== undefined ? { allergies: adopted.allergies, no_known_allergy: false } : {}),
      ...(adopted.conditions !== undefined ? { conditions: adopted.conditions } : {}),
      ...(adopted.implants !== undefined ? { implants: adopted.implants } : {}),
      ...(adopted.emergency_med_location !== undefined
        ? { emergency_med_location: adopted.emergency_med_location }
        : {}),
      source: 'ocr_confirmed',
    }));
    setDraftUnsaved(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (/密码|\b\d{6}\b/.test(form.entry_guide)) {
      toast('为保障住户安全，入户指引请勿直接填写 6 位门锁密码', 'err');
      return;
    }
    setSaving(true);
    try {
      const next = await saveVaultCapsule(form, view.member_id);
      setDraftUnsaved(false);
      onUpdated(next);
      toast('急救与入户胶囊已加密保存');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败，请重试', 'err');
    } finally {
      setSaving(false);
    }
  };

  const confirmRevoke = async () => {
    if (revoking) return;
    setRevoking(true);
    try {
      const next = await revokeVaultConsent(view.member_id);
      setRevokeOpen(false);
      onUpdated(next);
      toast('已撤回同意并物理清空急救卡密文');
    } catch (err) {
      toast(err instanceof Error ? err.message : '撤回失败，请重试', 'err');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <>
      {view.members.length > 1 && (
        <div className="vault-member-tabs" role="tablist" aria-label="切换同户家庭成员">
          {view.members.map((m) => {
            const active = (selectedMember ?? view.member_id) === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`vault-member-tab${active ? ' on' : ''}`}
                onClick={() => onSelectMember(m.id)}
              >
                {m.name}（{m.relation}）
              </button>
            );
          })}
        </div>
      )}

      <section className="vault-card vault-ocr-entry">
        <div>
          <h3>拍病历 / 出院单智能填卡</h3>
          <p>社区本地算力提取血型、过敏原与诊断草稿，照片与文字绝不出院墙</p>
        </div>
        <Button kind="ghost" type="button" onClick={() => setOcrOpen(true)}>
          <Camera size={18} aria-hidden="true" /> 拍照识图
        </Button>
      </section>

      {draftUnsaved && (
        <div className="vault-unsaved-banner" role="status">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>已填入本地识图草稿（尚未落库），请逐项核对无误后点击底部「加密保存急救卡」。</span>
        </div>
      )}

      <form className="vault-form-stack" onSubmit={save}>
        {/* 1. 血型大按钮单选 */}
        <section className="vault-card">
          <h3>1. 血型（大按钮单选）</h3>
          <div className="vault-blood-grid" role="radiogroup" aria-label="选择血型">
            {BLOOD_TYPES.map((bt) => {
              const on = form.blood_type === bt;
              return (
                <button
                  key={bt}
                  type="button"
                  className={`vault-blood-btn${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => setForm((cur) => ({ ...cur, blood_type: bt }))}
                >
                  {bt}
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. 严重过敏原醒目红签 */}
        <section className="vault-card vault-allergy-card">
          <div className="vault-head-row">
            <div className="vault-title-icon danger">
              <ShieldAlert size={22} aria-hidden="true" />
              <h3>2. 严重药物与物质过敏（红签置顶）</h3>
            </div>
          </div>
          <p>现场急救页将以红底白字置顶展示，防止急救误用过敏药物。</p>

          <label className="vault-switch-row">
            <span>
              <strong>确认无已知药物过敏</strong>
              <small>勾选后会清空上方过敏红签，并在急救页注明</small>
            </span>
            <input
              type="checkbox"
              checked={form.no_known_allergy}
              onChange={(e) =>
                setForm((cur) => ({
                  ...cur,
                  no_known_allergy: e.target.checked,
                  allergies: e.target.checked ? [] : cur.allergies,
                }))
              }
            />
          </label>

          {!form.no_known_allergy && (
            <>
              <div className="vault-chip-row">
                {COMMON_ALLERGIES.map((al) => {
                  const on = form.allergies.includes(al);
                  return (
                    <button
                      key={al}
                      type="button"
                      className={`vault-red-chip${on ? ' on' : ''}`}
                      aria-pressed={on}
                      onClick={() => setForm((cur) => ({ ...cur, allergies: toggleItem(cur.allergies, al) }))}
                    >
                      {al}
                    </button>
                  );
                })}
              </div>

              {form.allergies.length > 0 && (
                <div className="vault-selected-red-tags">
                  {form.allergies.map((al) => (
                    <span key={al} className="vault-red-badge">
                      ⚠️ 禁：{al}
                      <button
                        type="button"
                        aria-label={`移除过敏原${al}`}
                        onClick={() =>
                          setForm((cur) => ({
                            ...cur,
                            allergies: cur.allergies.filter((x) => x !== al),
                          }))
                        }
                      >
                        <X size={15} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="vault-inline-add">
                <label htmlFor={customAllergyId} className="vault-sr-only">
                  补充其他严重过敏原
                </label>
                <input
                  id={customAllergyId}
                  type="text"
                  maxLength={30}
                  placeholder="补充其他过敏原，如：普鲁卡因"
                  value={customAllergy}
                  onChange={(e) => setCustomAllergy(e.target.value)}
                />
                <Button kind="ghost" type="button" onClick={addCustomAllergy} disabled={!customAllergy.trim()}>
                  <Plus size={17} aria-hidden="true" /> 添加红签
                </Button>
              </div>
            </>
          )}
        </section>

        {/* 3. 体内植入物与重要基础病 */}
        <section className="vault-card">
          <h3>3. 体内植入物与重要基础病</h3>
          <p>如装有心脏起搏器，请务必点选，提示医护避免强磁场检查。</p>

          <small className="vault-sub-label">体内植入物快捷标签</small>
          <div className="vault-chip-row">
            {COMMON_IMPLANTS.map((imp) => {
              const on = form.implants.includes(imp);
              return (
                <button
                  key={imp}
                  type="button"
                  className={`vault-tag-chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => setForm((cur) => ({ ...cur, implants: toggleItem(cur.implants, imp) }))}
                >
                  {imp}
                </button>
              );
            })}
          </div>

          <small className="vault-sub-label">重要基础病快捷标签</small>
          <div className="vault-chip-row">
            {COMMON_CONDITIONS.map((cond) => {
              const on = form.conditions.includes(cond);
              return (
                <button
                  key={cond}
                  type="button"
                  className={`vault-tag-chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => setForm((cur) => ({ ...cur, conditions: toggleItem(cur.conditions, cond) }))}
                >
                  {cond}
                </button>
              );
            })}
          </div>

          <div className="vault-inline-add">
            <label htmlFor={customConditionId} className="vault-sr-only">
              补充其他基础病或植入物
            </label>
            <input
              id={customConditionId}
              type="text"
              maxLength={40}
              placeholder="补充其他诊断，如：慢性肾病"
              value={customCondition}
              onChange={(e) => setCustomCondition(e.target.value)}
            />
            <Button kind="ghost" type="button" onClick={addCustomCondition} disabled={!customCondition.trim()}>
              <Plus size={17} aria-hidden="true" /> 添加
            </Button>
          </div>
        </section>

        {/* 4. 急救药位置与本地在服药联动 */}
        <section className="vault-card">
          <h3>4. 急救药存放位置与在吃药挂接</h3>

          <label htmlFor={medLocId} className="vault-field">
            <span>常用急救药存放位置（选填）</span>
            <input
              id={medLocId}
              type="text"
              maxLength={80}
              placeholder="例如：主卧床头柜第一层红色药盒（硝酸甘油）"
              value={form.emergency_med_location}
              onChange={(e) => setForm((cur) => ({ ...cur, emergency_med_location: e.target.value }))}
            />
          </label>

          <label className="vault-switch-row">
            <span>
              <strong>附带我的本地在吃药清单</strong>
              <small>仅在合法应急调阅瞬间从本社区「用药提醒」只读挂接，平时不冗余落盘</small>
            </span>
            <input
              type="checkbox"
              checked={form.include_active_medications}
              onChange={(e) => setForm((cur) => ({ ...cur, include_active_medications: e.target.checked }))}
            />
          </label>

          <label className="vault-switch-row">
            <span>
              <strong>呼救无人确认升级值班时允许当班实名调阅</strong>
              <small>开启后，若呼救超时无人确认转物业上门，当班人员可限时调阅本急救卡</small>
            </span>
            <input
              type="checkbox"
              checked={form.allow_auto_break_glass}
              onChange={(e) => setForm((cur) => ({ ...cur, allow_auto_break_glass: e.target.checked }))}
            />
          </label>
        </section>

        {/* 5. 选填应急入户指引与紧急联系人 */}
        <section className="vault-card">
          <h3>5. 应急入户指引与紧急联系人</h3>
          <div className="vault-warn-box">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>请勿直接填写日常 6 位门锁密码；建议填写备用钥匙联系人或防盗链提示。</span>
          </div>

          <label htmlFor={entryGuideId} className="vault-field">
            <span>选填应急入户指引</span>
            <textarea
              id={entryGuideId}
              rows={2}
              maxLength={100}
              placeholder="例如：备用钥匙存放在同小区 2 栋 301 女儿处；大门内侧未挂防盗链"
              value={form.entry_guide}
              onChange={(e) => setForm((cur) => ({ ...cur, entry_guide: e.target.value }))}
            />
          </label>

          <div className="vault-contact-grid">
            <label htmlFor={contactNameId} className="vault-field">
              <span>紧急联系人姓名</span>
              <input
                id={contactNameId}
                type="text"
                maxLength={24}
                placeholder="如：林敏"
                value={form.emergency_contact.name}
                onChange={(e) =>
                  setForm((cur) => ({
                    ...cur,
                    emergency_contact: { ...cur.emergency_contact, name: e.target.value },
                  }))
                }
              />
            </label>
            <label htmlFor={contactRelId} className="vault-field">
              <span>关系</span>
              <input
                id={contactRelId}
                type="text"
                maxLength={16}
                placeholder="如：女儿"
                value={form.emergency_contact.relation}
                onChange={(e) =>
                  setForm((cur) => ({
                    ...cur,
                    emergency_contact: { ...cur.emergency_contact, relation: e.target.value },
                  }))
                }
              />
            </label>
          </div>

          <label htmlFor={contactPhoneId} className="vault-field">
            <span>紧急联系人电话</span>
            <input
              id={contactPhoneId}
              type="tel"
              maxLength={20}
              placeholder="如：13800138000"
              value={form.emergency_contact.phone}
              onChange={(e) =>
                setForm((cur) => ({
                  ...cur,
                  emergency_contact: { ...cur.emergency_contact, phone: e.target.value },
                }))
              }
            />
          </label>
        </section>

        <section className="vault-card vault-save-footer">
          <Button type="submit" block loading={saving}>
            <CheckCircle2 size={20} aria-hidden="true" /> 加密保存急救卡
          </Button>
          <p className="vault-meta-note">
            信息来源：{form.source === 'ocr_confirmed' ? '本地病历识图核对确认' : '本人或同户家人手填'}
            {' · '}
            {view.confirmed_at ? `最后确认时间：${formatVaultTime(view.confirmed_at)}` : '尚未首次保存'}
          </p>
          <button type="button" className="vault-revoke-btn" onClick={() => setRevokeOpen(true)}>
            <Trash2 size={16} aria-hidden="true" /> 撤回健康信息同意并清空急救卡
          </button>
        </section>
      </form>

      <ReceiptsSection receipts={view.receipts} />

      {ocrOpen && (
        <OcrDraftSheet
          key={view.member_id}
          memberId={view.member_id}
          current={form}
          onClose={() => setOcrOpen(false)}
          onAdopt={handleAdoptDraft}
        />
      )}

      {revokeOpen && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="取消撤回"
            onClick={() => !revoking && setRevokeOpen(false)}
          />
          <div className="vault-sheet" role="dialog" aria-modal="true" aria-labelledby="vault-revoke-title">
            <h3 id="vault-revoke-title">确认撤回同意并物理清空急救卡？</h3>
            <p className="vault-sheet-desc">
              撤回后，系统将立即物理删除本户已加密保存的血型、过敏原、植入物与入户指引，所有在途应急调阅链接即刻作废。
            </p>
            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={revoking} onClick={() => setRevokeOpen(false)}>
                先保留
              </Button>
              <Button kind="danger" type="button" loading={revoking} onClick={() => void confirmRevoke()}>
                确认撤回清空
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function CapsulePage() {
  const [memberId, setMemberId] = useState<number>();
  const load = useCallback((signal: AbortSignal) => getVaultCapsule(memberId, signal), [memberId]);
  const { data, error, errorObj, reload, setData } = useVaultLoad(load);
  const pilot = extractPilotInfo(errorObj, data);

  return (
    <div className="r-page vault-page">
      <NavBar title="最小急救与入户胶囊" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {!tokenStore.get() ? (
            <section className="vault-card">
              <Empty>
                <b>请先登录居民账号</b>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/capsule`)}`}
              >
                居民登录
              </Link>
            </section>
          ) : pilot ? (
            <PilotNotice info={pilot} onRetry={reload} />
          ) : error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !data ? (
            <CapsuleSkeleton />
          ) : !data.consented ? (
            <>
              <HealthConsentCard houseLabel={data.house_label} onAgreed={setData} />
              <ReceiptsSection receipts={data.receipts} />
            </>
          ) : (
            <CapsuleEditor view={data} selectedMember={memberId} onSelectMember={setMemberId} onUpdated={setData} />
          )}
        </div>
      </div>
    </div>
  );
}

/** 独立调阅回执页（供站内信跳转 /r/s/vault/receipts 使用） */
export function ReceiptsPage() {
  const load = useCallback((signal: AbortSignal) => getVaultReceipts(signal), []);
  const { data, error, reload } = useVaultLoad(load);
  return (
    <div className="r-page vault-page">
      <NavBar title="应急调阅回执" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !data ? (
            <Skeleton>
              <div className="vault-card vault-sk-stack">
                <Sk w="48%" h={22} r={8} />
                <Sk w="86%" h={18} r={6} />
                <Sk w="64%" h={16} r={6} />
              </div>
            </Skeleton>
          ) : (
            <>
              <ReceiptsSection receipts={data} />
              <Link className="vault-link muted" to={`${VAULT_BASE}/capsule`}>
                返回最小急救与入户胶囊
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
