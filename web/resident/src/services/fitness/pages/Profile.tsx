import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  AppleMultiChipGroup,
  Button,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, getHome, getOptions, type Profile as ProfileT, saveProfile } from '../api';
import { usePlanMaker } from './Home';

function Choice<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: [T, string][];
  value: T | undefined;
  onChange: (v: T) => void;
  ariaLabel?: string;
}) {
  return (
    <AppleChipGroup
      options={options.map(([k, label]) => ({ value: String(k), label }))}
      value={value === undefined ? '' : String(value)}
      onChange={(v) => {
        const hit = options.find(([k]) => String(k) === v);
        if (hit) onChange(hit[0]);
      }}
      ariaLabel={ariaLabel}
      variant="chips"
      layout="wrap"
    />
  );
}

/** 问卷：目标、基础、每次多久、每周几天、器械、伤病。保存后可以直接排计划。 */
export default function Profile() {
  const navigate = useNavigate();
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getOptions(), getHome()]));
  const [form, setForm] = useState<Partial<ProfileT>>({ equipment: [] });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const maker = usePlanMaker(() => navigate(BASE, { replace: true }));

  useEffect(() => {
    const p = data?.[1].profile;
    if (p) setForm(p);
  }, [data]);

  const set = (patch: Partial<ProfileT>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };

  if (error)
    return (
      <div className="r-page ft-page">
        <NavBar title="训练问卷" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="r-page ft-page">
        <NavBar title="训练问卷" />
        <ProfileSkeleton />
        <div className="ft-actions">
          <Button block disabled>
            保存
          </Button>
        </div>
      </div>
    );
  const [opt] = data;
  const ready = form.goal && form.level && form.minutes && form.days_per_week;
  const gear = form.equipment ?? [];
  const toggle = (k: string) => set({ equipment: gear.includes(k) ? gear.filter((x) => x !== k) : [...gear, k] });

  const save = () => {
    if (!ready) return;
    setSaving(true);
    saveProfile({
      goal: form.goal as string,
      level: form.level as string,
      minutes: form.minutes as number,
      days_per_week: form.days_per_week as number,
      equipment: gear,
      limits: form.limits ?? '',
    }).then(
      () => {
        setSaving(false);
        setSaved(true);
        toast('保存好了');
      },
      (e: Error) => {
        setSaving(false);
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page ft-page">
      <NavBar title="训练问卷" />
      <div className="r-scroll ft-scroll">
        <div className="r-card ft-q">
          <h3>想练成什么样</h3>
          <Choice
            ariaLabel="训练目标"
            options={Object.entries(opt.goals)}
            value={form.goal}
            onChange={(goal) => set({ goal })}
          />
          <h3>现在的运动基础</h3>
          <Choice
            ariaLabel="运动基础"
            options={Object.entries(opt.levels)}
            value={form.level}
            onChange={(level) => set({ level })}
          />
          <h3>每次能练多久</h3>
          <Choice
            ariaLabel="每次时长"
            options={opt.minutes.map((m): [number, string] => [m, `${m} 分钟`])}
            value={form.minutes}
            onChange={(minutes) => set({ minutes })}
          />
          <h3>每周练几天</h3>
          <Choice
            ariaLabel="每周天数"
            options={opt.days_per_week.map((d): [number, string] => [d, `${d} 天`])}
            value={form.days_per_week}
            onChange={(days_per_week) => set({ days_per_week })}
          />
          <h3>
            手边有什么器械 <small>可多选，不选就是徒手</small>
          </h3>
          <AppleMultiChipGroup
            options={Object.entries(opt.equipment).map(([k, label]) => ({ value: k, label }))}
            values={gear}
            onToggle={toggle}
            ariaLabel="手边器械"
            layout="wrap"
          />
          <h3>
            伤病和要注意的 <small>选填</small>
          </h3>
          <textarea
            className="ft-text"
            rows={3}
            maxLength={100}
            placeholder="比如：膝盖以前扭伤过、有高血压、腰不好"
            value={form.limits ?? ''}
            onChange={(e) => set({ limits: e.target.value })}
          />
        </div>
        <p className="ft-note">{opt.disclaimer}</p>
      </div>
      <div className="ft-actions">
        {saved ? (
          <Button block loading={maker.busy} onClick={maker.run}>
            {maker.busy ? '教练正在排计划，要十几秒…' : '按这个排计划'}
          </Button>
        ) : (
          <Button block disabled={!ready} loading={saving} onClick={save}>
            保存
          </Button>
        )}
      </div>
    </div>
  );
}

/** 问卷骨架：六个问题标题照常，下面各一排选项胶囊（个数和真实选项差不多），最后伤病输入框 */
function ProfileSkeleton() {
  const chips = (ws: number[]) => (
    <div className="ft-chips">
      {ws.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
        <Sk key={i} w={w} h={40} r={20} className="ft-sk-out" />
      ))}
    </div>
  );
  return (
    <Skeleton className="r-scroll ft-scroll">
      <div className="r-card ft-q">
        <h3>想练成什么样</h3>
        {chips([64, 94, 94, 94])}
        <h3>现在的运动基础</h3>
        {chips([94, 80, 78])}
        <h3>每次能练多久</h3>
        {chips([88, 90, 88, 88])}
        <h3>每周练几天</h3>
        {chips([64, 64, 64, 64])}
        <h3>
          手边有什么器械 <small>可多选，不选就是徒手</small>
        </h3>
        {chips([64, 78, 64, 78, 64, 108])}
        <h3>
          伤病和要注意的 <small>选填</small>
        </h3>
        <Sk w="100%" h={86} r={12} className="ft-sk-out" />
      </div>
    </Skeleton>
  );
}
