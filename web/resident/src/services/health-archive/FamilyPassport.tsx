import {
  Activity,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileScan,
  HeartPulse,
  PenLine,
  Pill,
  Plus,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleInfoLink, useToast } from '../../components';
import { AppleChipGroup } from '../../components/AppleChipGroup';
import { AppleDatePicker, AppleSelect } from '../../components/ApplePickers';
import '../../components/family-glass.css';
import { BillsSheet } from '../bills/BillsUi';
import '../bills/bills.css';
import { stagger } from './ArchiveUi';
import './archive-paper.css';
import { type ArchivePayload, type HealthArchive, type MemberPayload, RELATIONS } from './api';

const PASTELS = [
  { bg: '#E6F4E1', fg: '#1F5E34' },
  { bg: '#EFE7FA', fg: '#5B3A9E' },
  { bg: '#FCE8D8', fg: '#8A4B24' },
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#FADCEB', fg: '#9D225C' },
  { bg: '#D6F3E7', fg: '#0F6B46' },
  { bg: '#E8DCE0', fg: '#623B46' },
] as const;

export function pastelOf(seed: string) {
  let v = 0;
  for (const c of seed) v = (v * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return PASTELS[v % PASTELS.length];
}

function ageText(birthDate: string | null): string {
  if (!birthDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate);
  if (!m) return '';
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  const md = (now.getMonth() + 1) * 100 + now.getDate();
  if (md < Number(m[2]) * 100 + Number(m[3])) age -= 1;
  return age >= 0 && age <= 130 ? `${age} 岁` : '';
}

export interface SwitcherPerson {
  id: number; // 0 = 本人
  name: string;
  relation: string;
  subtitle: string;
  isSelf: boolean;
}

/** 顶部叠放粉彩头像液态玻璃切换器（支持切换、新增与删除关联人） */
export function MemberSwitcher({
  people,
  selectedId,
  onSelect,
  onAdd,
  onDelete,
}: {
  people: SwitcherPerson[];
  selectedId: number;
  onSelect: (id: number) => void;
  onAdd: () => void;
  onDelete: (person: SwitcherPerson) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const active = people.find((p) => p.id === selectedId) ?? people[0];

  return (
    <div className="ha-p-bar ha-in" style={stagger(0)}>
      <div className="fgp-anchor" ref={ref} data-no-drawer>
        <button
          type="button"
          className="fgp-well"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="fgp-stack" aria-hidden="true">
            {people.slice(0, 4).map((p, idx) => {
              const t = pastelOf(p.name);
              return (
                <span
                  key={p.id}
                  className={`fgp-dot${p.id === selectedId ? ' is-on' : ''}`}
                  style={{
                    background: t.bg,
                    color: t.fg,
                    zIndex: p.id === selectedId ? 10 : people.length - idx,
                  }}
                >
                  {p.name.slice(0, 1)}
                </span>
              );
            })}
          </span>
          <span className="fgp-active-name">{active?.name ?? '我'}</span>
          <ChevronDown size={14} strokeWidth={2.4} className={`fgp-chev${open ? ' is-open' : ''}`} aria-hidden="true" />
        </button>

        {open && (
          <div className="fgp-pop is-open ha-p-pop" role="listbox" aria-label="家庭健康档案">
            <div className="fgp-pop-head">
              <span>家庭档案 · {people.length} 人</span>
              <button
                type="button"
                className="ha-p-pop-add"
                onClick={() => {
                  setOpen(false);
                  onAdd();
                }}
              >
                <Plus size={13} strokeWidth={2.6} />
                添加
              </button>
            </div>
            <div className="fgp-pop-list">
              {people.map((p) => {
                const t = pastelOf(p.name);
                const on = p.id === selectedId;
                return (
                  <div key={p.id} className={`ha-p-pop-item${on ? ' is-on' : ''}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={on}
                      className="ha-p-pop-main"
                      onClick={() => {
                        onSelect(p.id);
                        setOpen(false);
                      }}
                    >
                      <span className="fgp-row-av" style={{ background: t.bg, color: t.fg }}>
                        {p.name.slice(0, 1)}
                      </span>
                      <span className="fgp-row-tx">
                        <b>
                          {p.name}
                          <em className="ha-p-rel-tag">{p.relation}</em>
                        </b>
                        <small>{p.subtitle}</small>
                      </span>
                      {on && <Check size={16} strokeWidth={2.6} className="ha-p-check" aria-hidden="true" />}
                    </button>
                    {!p.isSelf && (
                      <button
                        type="button"
                        className="ha-p-pop-del"
                        aria-label={`删除 ${p.name} 的档案`}
                        onClick={() => {
                          setOpen(false);
                          onDelete(p);
                        }}
                      >
                        <Trash2 size={14} strokeWidth={2.1} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <button type="button" className="ha-p-add-btn" onClick={onAdd}>
        <UserPlus size={14} strokeWidth={2.3} />
        添加关联人
      </button>
    </div>
  );
}

/** 苹果健康护照风详情视图 */
export function PassportArchive({
  person,
  archive,
  chronicEnabled,
  onEdit,
  onDelete,
  onCopy,
}: {
  person: SwitcherPerson;
  archive: HealthArchive | null;
  chronicEnabled: boolean;
  onEdit: () => void;
  onDelete?: () => void;
  onCopy: (text: string) => Promise<boolean>;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const tone = pastelOf(person.name);

  if (!archive) {
    return (
      <div className="ha-p-empty ha-in" style={stagger(1)}>
        <span className="ha-p-av big" style={{ background: tone.bg, color: tone.fg }}>
          {person.name.slice(0, 1)}
        </span>
        <b>还没有建立{person.isSelf ? '本人' : `「${person.name}」的`}健康档案</b>
        <p>录入身高体重、血型、过敏史与基础病，就诊或问 AI 管家时一键带出。</p>
        <button type="button" className="ha-p-primary-btn" onClick={onEdit}>
          <Plus size={16} strokeWidth={2.4} />
          立即完善档案
        </button>
      </div>
    );
  }

  const hasAllergy = !!archive.allergies?.trim();
  const metaBits = [
    person.relation,
    archive.sex_name && archive.sex_name !== '未填写' ? archive.sex_name : '',
    ageText(archive.birth_date),
    archive.blood_type_name && archive.blood_type_name !== '不清楚' ? `${archive.blood_type_name} 型` : '',
  ].filter(Boolean);

  const handleCopy = () => {
    if (!archive.emergency_contact) return;
    void onCopy(archive.emergency_contact).then((ok) => {
      if (ok) {
        setCopied(true);
        toast('已复制紧急联系人');
        window.setTimeout(() => setCopied(false), 1800);
      } else {
        toast('复制失败', 'err');
      }
    });
  };

  const bmiStatus =
    archive.bmi == null
      ? '待测'
      : archive.bmi < 18.5
        ? '偏轻'
        : archive.bmi < 24
          ? '正常'
          : archive.bmi < 28
            ? '偏重'
            : '偏胖';

  return (
    <div key={person.id} className="ha-p-body">
      {/* ① 1:1 折角齿边纸质健康档案单 */}
      <div className="ha-paper-wrap ha-in" style={stagger(1)}>
        <article className="ha-paper-card" aria-label="个人健康档案单">
          <span className="ha-paper-fold" aria-hidden="true" />

          {/* 顶部身份行 */}
          <header className="ha-paper-head">
            <span className="ha-paper-av" aria-hidden="true">
              {person.name.slice(0, 1)}
            </span>
            <div className="ha-paper-id">
              <h2>{person.name}</h2>
              <p>{metaBits.join(' · ') || '基础信息待完善'}</p>
            </div>
            <button type="button" className="ha-paper-edit" onClick={onEdit}>
              <PenLine size={12} strokeWidth={2.3} />
              编辑
            </button>
          </header>

          {/* 三列关键体征条 */}
          <div className="ha-paper-meta3">
            <div className="ha-paper-meta-cell">
              <span>HEIGHT · 身高</span>
              <strong>{archive.height_cm == null ? '—' : `${archive.height_cm} cm`}</strong>
            </div>
            <div className="ha-paper-meta-cell">
              <span>WEIGHT · 体重</span>
              <strong>{archive.weight_kg == null ? '—' : `${archive.weight_kg} kg`}</strong>
            </div>
            <div className="ha-paper-meta-cell">
              <span>BLOOD · 血型</span>
              <strong>
                {archive.blood_type_name && archive.blood_type_name !== '不清楚'
                  ? `${archive.blood_type_name} 型`
                  : ageText(archive.birth_date) || '—'}
              </strong>
            </div>
          </div>

          {/* 档案明细行 */}
          <div className="ha-paper-table-head">
            <span>档案项目</span>
            <span>记录详情</span>
          </div>
          <div className="ha-paper-rows">
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">
                {hasAllergy && <i className="ha-paper-dot" aria-hidden="true" />}
                过敏史
              </span>
              <span className={`ha-paper-row-v${hasAllergy ? '' : ' is-empty'}`}>
                {hasAllergy ? archive.allergies : '暂无过敏记录'}
              </span>
            </div>
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">基础病</span>
              <span className={`ha-paper-row-v${archive.conditions?.trim() ? '' : ' is-empty'}`}>
                {archive.conditions?.trim() || '暂无记录'}
              </span>
            </div>
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">长期用药</span>
              <span className={`ha-paper-row-v${archive.medications?.trim() ? '' : ' is-empty'}`}>
                {archive.medications?.trim() || '暂无记录'}
              </span>
            </div>
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">出生日期</span>
              <span className={`ha-paper-row-v${archive.birth_date ? '' : ' is-empty'}`}>
                {archive.birth_date || '未填写'}
              </span>
            </div>
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">紧急联系</span>
              <span className={`ha-paper-row-v${archive.emergency_contact ? '' : ' is-empty'}`}>
                {archive.emergency_contact ? (
                  <button
                    type="button"
                    className={`ha-paper-copy-btn${copied ? ' is-copied' : ''}`}
                    aria-label="复制紧急联系人"
                    onClick={handleCopy}
                  >
                    <span>{archive.emergency_contact}</span>
                    {copied ? <Check size={13} strokeWidth={2.6} /> : <Copy size={13} strokeWidth={2} />}
                  </button>
                ) : (
                  '未填写'
                )}
              </span>
            </div>
            <div className="ha-paper-row">
              <span className="ha-paper-row-k">健康备注</span>
              <span className={`ha-paper-row-v${archive.note?.trim() ? '' : ' is-empty'}`}>
                {archive.note?.trim() || '未填写'}
              </span>
            </div>
          </div>

          {/* 底部汇总与 BMI 大字（1:1 复刻 SUBTOTAL / Total） */}
          <div className="ha-paper-subtotals">
            <div className="ha-paper-subrow">
              <span>档案更新</span>
              <span>{archive.updated_at ? archive.updated_at.slice(0, 10) : '今日'}</span>
            </div>
            <div className="ha-paper-subrow">
              <span>BMI 参考</span>
              <span>正常 18.5–23.9</span>
            </div>
          </div>

          <div className="ha-paper-total">
            <span className="ha-paper-total-k">BMI 指数</span>
            <span className="ha-paper-total-v">
              {archive.bmi == null ? '—' : archive.bmi.toFixed(1)}
              <small>.{bmiStatus}</small>
            </span>
          </div>
        </article>
        <div className="ha-paper-teeth" aria-hidden="true" />
      </div>

      {/* ⑤ 养老五件套快捷联动胶囊 */}
      <section className="ha-section ha-in" style={stagger(5)}>
        <div className="ha-sec-head">
          <h3>快捷联动</h3>
        </div>
        <div className="ha-p-links">
          <Link to="/s/report/new" className="ha-p-link-pill">
            <FileScan size={15} strokeWidth={2.1} />
            拍体检报告
          </Link>
          <Link to="/s/medication/" className="ha-p-link-pill">
            <Pill size={15} strokeWidth={2.1} />
            今日用药
          </Link>
          <Link to="/s/chronic/" className="ha-p-link-pill">
            <Activity size={15} strokeWidth={2.1} />
            慢病监测
          </Link>
        </div>
        {person.isSelf && chronicEnabled && (
          <div className="ha-panel" style={{ marginTop: 10 }}>
            <Link className="ha-link" to="/s/chronic/add">
              <span className="ha-link-ic is-accent" aria-hidden="true">
                <Plus size={18} strokeWidth={2.2} />
              </span>
              <div className="ha-visit">
                <b>记一笔测量</b>
                <small>前往慢病管理记录血压、血糖、心率或体重</small>
              </div>
              <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
            </Link>
            <Link className="ha-link" to="/s/chronic/followups">
              <span className="ha-link-ic" aria-hidden="true">
                <CalendarDays size={18} strokeWidth={2} />
              </span>
              <div className="ha-visit">
                <b>随访记录</b>
                <small>查看家庭医生随访安排与历史</small>
              </div>
              <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
            </Link>
          </div>
        )}
      </section>

      {!person.isSelf && onDelete && (
        <button type="button" className="ha-p-del-btn ha-in" style={stagger(6)} onClick={onDelete}>
          <Trash2 size={15} strokeWidth={2.1} />
          删除「{person.name}」的档案
        </button>
      )}

      <p className="ha-note">健康档案用于家庭查看与同步，不替代医生诊断。</p>
    </div>
  );
}

/** 新增 / 编辑档案弹窗（复用 BillsSheet） */
export function ArchiveFormSheet({
  open,
  mode,
  initial,
  busy,
  onClose,
  onSaveSelf,
  onSaveMember,
}: {
  open: boolean;
  mode: 'self' | 'create' | 'edit-member';
  initial: (Partial<HealthArchive> & { name?: string; relation?: string; id?: number }) | null;
  busy: boolean;
  onClose: () => void;
  onSaveSelf: (body: ArchivePayload) => Promise<void>;
  onSaveMember: (body: MemberPayload, id?: number) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('妈妈');
  const [birthDate, setBirthDate] = useState('');
  const [sex, setSex] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [blood, setBlood] = useState('unknown');
  const [allergies, setAllergies] = useState('');
  const [conditions, setConditions] = useState('');
  const [medications, setMedications] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? '');
    setRelation(initial?.relation || '妈妈');
    setBirthDate(initial?.birth_date ?? '');
    setSex(initial?.sex ?? '');
    setHeight(initial?.height_cm != null ? String(initial.height_cm) : '');
    setWeight(initial?.weight_kg != null ? String(initial.weight_kg) : '');
    setBlood(initial?.blood_type || 'unknown');
    setAllergies(initial?.allergies ?? '');
    setConditions(initial?.conditions ?? '');
    setMedications(initial?.medications ?? '');
    setContact(initial?.emergency_contact ?? '');
    setNote(initial?.note ?? '');
  }, [open, initial]);

  const submit = async () => {
    const base: ArchivePayload = {
      birth_date: birthDate.trim() || null,
      sex,
      height_cm: height.trim() ? Number(height) : null,
      weight_kg: weight.trim() ? Number(weight) : null,
      blood_type: blood,
      allergies: allergies.trim(),
      conditions: conditions.trim(),
      medications: medications.trim(),
      emergency_contact: contact.trim(),
      note: note.trim(),
    };
    if (mode === 'self') {
      await onSaveSelf(base);
    } else {
      if (!name.trim()) return;
      await onSaveMember({ ...base, name: name.trim(), relation: relation.trim() }, initial?.id);
    }
  };

  const title = mode === 'self' ? '编辑本人档案' : mode === 'create' ? '添加关联人档案' : '编辑关联人档案';

  return (
    <BillsSheet open={open} title={title} subtitle="保存到家庭健康档案，就诊与问诊可一键带出" onClose={onClose}>
      <div className="ha-f-form">
        {mode !== 'self' && (
          <div className="ha-f-field">
            <span>与本人关系</span>
            <AppleChipGroup ariaLabel="与本人关系" options={RELATIONS} value={relation} onChange={setRelation} />
          </div>
        )}

        {/* ① Apple Health 1:1 分组表单：基本资料 */}
        <div className="ap-form-group">
          {mode !== 'self' && (
            <label className="ap-form-row">
              <span className="ap-form-lbl">姓名</span>
              <input
                value={name}
                maxLength={40}
                placeholder="必填（如：妈妈、小雨）"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <div className="ap-form-row">
            <span className="ap-form-lbl">出生日期</span>
            <AppleDatePicker value={birthDate} onChange={setBirthDate} placeholder="选填" ariaLabel="出生日期" />
          </div>
          <div className="ap-form-row">
            <span className="ap-form-lbl">性别</span>
            <AppleSelect
              value={sex}
              onChange={setSex}
              ariaLabel="性别"
              options={[
                { value: '', label: '选填' },
                { value: 'female', label: '女' },
                { value: 'male', label: '男' },
                { value: 'other', label: '其他' },
              ]}
            />
          </div>
          <label className="ap-form-row">
            <span className="ap-form-lbl">身高</span>
            <span className="ap-form-unit">
              <input
                type="number"
                inputMode="decimal"
                value={height}
                placeholder="选填"
                onChange={(e) => setHeight(e.target.value)}
              />
              <small>cm</small>
            </span>
          </label>
          <label className="ap-form-row">
            <span className="ap-form-lbl">体重</span>
            <span className="ap-form-unit">
              <input
                type="number"
                inputMode="decimal"
                value={weight}
                placeholder="选填"
                onChange={(e) => setWeight(e.target.value)}
              />
              <small>kg</small>
            </span>
          </label>
          <div className="ap-form-row">
            <span className="ap-form-lbl">血型</span>
            <AppleSelect
              value={blood}
              onChange={setBlood}
              ariaLabel="血型"
              options={[
                { value: 'unknown', label: '不清楚' },
                { value: 'A', label: 'A 型' },
                { value: 'B', label: 'B 型' },
                { value: 'AB', label: 'AB 型' },
                { value: 'O', label: 'O 型' },
              ]}
            />
          </div>
        </div>

        {/* ② Apple Health 1:1 分组表单：健康与联系 */}
        <div className="ap-form-group">
          <label className="ap-form-row">
            <span className="ap-form-lbl">过敏史</span>
            <input
              value={allergies}
              maxLength={500}
              placeholder="如青霉素、海鲜（选填）"
              onChange={(e) => setAllergies(e.target.value)}
            />
          </label>
          <label className="ap-form-row is-multiline">
            <span className="ap-form-lbl">基础病</span>
            <textarea
              rows={2}
              value={conditions}
              maxLength={800}
              placeholder="如高血压、糖尿病（选填）"
              onChange={(e) => setConditions(e.target.value)}
            />
          </label>
          <label className="ap-form-row is-multiline">
            <span className="ap-form-lbl">长期用药</span>
            <textarea
              rows={2}
              value={medications}
              maxLength={800}
              placeholder="药名、剂量与频次（选填）"
              onChange={(e) => setMedications(e.target.value)}
            />
          </label>
          <label className="ap-form-row">
            <span className="ap-form-lbl">紧急联系人</span>
            <input
              value={contact}
              maxLength={80}
              placeholder="姓名（关系）手机号"
              onChange={(e) => setContact(e.target.value)}
            />
          </label>
          <label className="ap-form-row is-multiline">
            <span className="ap-form-lbl">备注</span>
            <textarea
              rows={2}
              value={note}
              maxLength={500}
              placeholder="饮食忌口、复查周期（选填）"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>

        <AppleInfoLink
          label="了解更多隐私保护…"
          note="您的家庭健康档案仅保存在本人账户下，只在您主动发起 AI 问诊、报告解读或用药提醒时按需带出，不会向第三方公开。"
        />

        <div className="ha-f-actions">
          <button type="button" className="ha-p-ghost-btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="ha-p-primary-btn"
            disabled={busy || (mode !== 'self' && !name.trim())}
            onClick={() => void submit()}
          >
            {busy ? '保存中…' : '保存档案'}
          </button>
        </div>
      </div>
    </BillsSheet>
  );
}
