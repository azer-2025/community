import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  DateField,
  Emoji,
  ErrorState,
  NavBar,
  SegmentedControl,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, getArchive, type HealthArchiveInput, saveArchive } from '../api';

export default function Form() {
  const [data, reload, error] = useLoad(getArchive);
  return (
    <div className="r-page ha-page">
      <NavBar title={data?.archive ? '更新健康档案' : '建立健康档案'} />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton className="r-card">
          <Sk w="100%" h={44} />
          <Sk w="100%" h={150} style={{ marginTop: 18 }} />
        </Skeleton>
      ) : (
        <ArchiveForm initial={data} />
      )}
    </div>
  );
}

function ArchiveForm({ initial }: { initial: Awaited<ReturnType<typeof getArchive>> }) {
  const archive = initial.archive;
  const [birthDate, setBirthDate] = useState(archive?.birth_date ?? '');
  const [sex, setSex] = useState(archive?.sex ?? '');
  const [height, setHeight] = useState(archive?.height_cm?.toString() ?? '');
  const [weight, setWeight] = useState(archive?.weight_kg?.toString() ?? '');
  const [bloodType, setBloodType] = useState(archive?.blood_type ?? 'unknown');
  const [allergies, setAllergies] = useState(archive?.allergies ?? '');
  const [conditions, setConditions] = useState(archive?.conditions ?? '');
  const [medications, setMedications] = useState(archive?.medications ?? '');
  const [emergencyContact, setEmergencyContact] = useState(archive?.emergency_contact ?? '');
  const [note, setNote] = useState(archive?.note ?? '');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    try {
      const body: HealthArchiveInput = {
        birth_date: birthDate || null,
        sex,
        height_cm: height ? Number(height) : null,
        weight_kg: weight ? Number(weight) : null,
        blood_type: bloodType,
        allergies,
        conditions,
        medications,
        emergency_contact: emergencyContact,
        note,
      };
      await saveArchive(body);
      toast('健康档案已保存');
      navigate(BASE, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '保存失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <form id="health-archive-form" className="r-scroll ha-scroll" onSubmit={submit}>
        <div className="r-card ha-form-intro">
          <Emoji e="🔒" size={23} tile={44} color="#3370ff" />
          <span>
            <b>仅本人可见</b>
            <small>基础信息由您自己维护，建议定期核对。</small>
          </span>
        </div>
        <section className="r-card ha-form">
          <h2>基本信息</h2>
          <span className="ha-label">出生日期</span>
          <DateField
            ariaLabel="出生日期"
            value={birthDate}
            max={new Date().toISOString().slice(0, 10)}
            yearStart={1900}
            yearEnd={new Date().getFullYear()}
            onChange={setBirthDate}
          />
          <span className="ha-label">性别</span>
          <SegmentedControl
            ariaLabel="性别"
            value={sex}
            onChange={setSex}
            options={[
              { value: '', label: '未填' },
              ...Object.entries(initial.sexes).map(([value, label]) => ({ value, label })),
            ]}
          />
          <div className="ha-inline">
            <label>
              身高（cm）
              <input
                className="ha-input"
                type="number"
                inputMode="decimal"
                min="50"
                max="250"
                value={height}
                onChange={(event) => setHeight(event.target.value)}
              />
            </label>
            <label>
              体重（kg）
              <input
                className="ha-input"
                type="number"
                inputMode="decimal"
                min="10"
                max="400"
                value={weight}
                onChange={(event) => setWeight(event.target.value)}
              />
            </label>
          </div>
          <span className="ha-label">血型</span>
          <div className="ha-chips">
            {Object.entries(initial.blood_types).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={bloodType === value} onClick={() => setBloodType(value)}>
                {label}
              </button>
            ))}
          </div>
        </section>
        <section className="r-card ha-form">
          <h2>健康情况</h2>
          <Field
            label="过敏"
            value={allergies}
            onChange={setAllergies}
            maxLength={500}
            placeholder="如：青霉素；没有可留空"
          />
          <Field
            label="基础病"
            value={conditions}
            onChange={setConditions}
            maxLength={800}
            placeholder="如：高血压、糖尿病"
          />
          <Field
            label="长期用药"
            value={medications}
            onChange={setMedications}
            maxLength={800}
            placeholder="药品名称和频次"
          />
        </section>
        <section className="r-card ha-form">
          <h2>紧急联系</h2>
          <Field
            label="紧急联系人"
            value={emergencyContact}
            onChange={setEmergencyContact}
            maxLength={80}
            placeholder="姓名与电话"
          />
          <Field label="备注" value={note} onChange={setNote} maxLength={2000} multiline />
        </section>
      </form>
      <div className="ha-actions">
        <Button type="submit" form="health-archive-form" block loading={busy}>
          保存健康档案
        </Button>
      </div>
    </>
  );
}

function Field({
  label,
  value,
  onChange,
  maxLength,
  placeholder,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <label className="ha-field" htmlFor={id}>
      {label}
      {multiline ? (
        <textarea
          id={id}
          className="ha-input"
          rows={4}
          maxLength={maxLength}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          className="ha-input"
          maxLength={maxLength}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}
