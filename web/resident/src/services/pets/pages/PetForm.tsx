import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, shrinkPhoto, useLoad, useToast } from '../../../components';
import {
  addPet,
  BASE,
  getMeta,
  getPet,
  type Meta,
  type PetDetail,
  type PetIn,
  todayCn,
  updatePet,
  uploadPhoto,
} from '../api';
import { PetAvatar } from '../parts';

/** 建宠物档案 / 改档案：照片、名字、猫狗、品种、性别、生日、体重。 */
export default function PetForm() {
  const { id } = useParams();
  const [meta, reloadMeta, metaErr] = useLoad(getMeta);
  const [old, reloadOld, oldErr] = useLoad(() => (id ? getPet(id) : Promise.resolve(null)), [id]);
  const error = metaErr || oldErr;
  return (
    <div className="r-page pt-page">
      <NavBar title={id ? '改档案' : '加一只宠物'} />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadOld();
          }}
        />
      ) : !meta || old === undefined ? (
        <FormSkeleton />
      ) : (
        <Form meta={meta} id={id} old={old} />
      )}
    </div>
  );
}

function Form({ meta, id, old }: { meta: Meta; id?: string; old: PetDetail | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [d, setD] = useState<PetIn>({
    name: old?.name ?? '',
    species: old?.species ?? 'cat',
    breed: old?.breed ?? '',
    gender: old?.gender ?? '',
    birthday: old?.birthday ?? null,
    weight_kg: old?.weight_kg ?? null,
    note: old?.note ?? '',
  });
  const [weight, setWeight] = useState(old?.weight_kg ? String(old.weight_kg) : '');
  const [preview, setPreview] = useState<string | null>(old?.photo ?? null);
  const [fileId, setFileId] = useState<number>();
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const local = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (local.current) URL.revokeObjectURL(local.current);
    },
    [],
  );
  const set = (patch: Partial<PetIn>) => setD((x) => ({ ...x, ...patch }));

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const p = await shrinkPhoto(file, { longSide: 1600 });
      if (local.current) URL.revokeObjectURL(local.current);
      local.current = p.url;
      setPreview(p.url);
      setFileId(await uploadPhoto(p.blob));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setBusy(true);
    const w = weight.trim() ? Number.parseFloat(weight) : null;
    const body = { ...d, weight_kg: w !== null && Number.isFinite(w) ? w : null, photo_file_id: fileId };
    try {
      const pet = id ? await updatePet(id, body) : await addPet(body);
      toast(id ? '改好了' : '建好档案了');
      navigate(`${BASE}/pet/${pet.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll pt-scroll">
        <div className="r-card">
          <button type="button" className="pt-photo-pick" onClick={() => input.current?.click()} disabled={uploading}>
            <PetAvatar species={d.species} src={preview} large />
            <span>
              <Camera size={16} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {uploading ? '正在上传…' : preview ? '换一张照片' : '加一张照片'}
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <label className="pt-label" htmlFor="pt-name" style={{ marginTop: 16 }}>
            名字
          </label>
          <input
            id="pt-name"
            className="pt-input"
            maxLength={meta.limits.name}
            placeholder="如：橘子"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
          />
          <span className="pt-label">是什么</span>
          <div className="pt-chips">
            {Object.entries(meta.species).map(([k, v]) => (
              <button
                key={k}
                type="button"
                aria-pressed={d.species === k}
                onClick={() => set({ species: k as PetIn['species'] })}
              >
                {v}
              </button>
            ))}
          </div>
          <label className="pt-label" htmlFor="pt-breed">
            品种（选填）
          </label>
          <input
            id="pt-breed"
            className="pt-input"
            maxLength={20}
            placeholder="如：英短、柯基、田园猫"
            value={d.breed}
            onChange={(e) => set({ breed: e.target.value })}
          />
          <span className="pt-label">性别</span>
          <div className="pt-chips">
            {Object.entries(meta.genders).map(([k, v]) => (
              <button key={k} type="button" aria-pressed={d.gender === k} onClick={() => set({ gender: k })}>
                {v}
              </button>
            ))}
          </div>
          <div className="pt-two">
            <div>
              <label className="pt-label" htmlFor="pt-bday">
                生日（选填）
              </label>
              <input
                id="pt-bday"
                className="pt-input"
                type="date"
                max={todayCn()}
                value={d.birthday ?? ''}
                onChange={(e) => set({ birthday: e.target.value || null })}
              />
            </div>
            <div>
              <label className="pt-label" htmlFor="pt-weight">
                体重 kg（选填）
              </label>
              <input
                id="pt-weight"
                className="pt-input"
                inputMode="decimal"
                placeholder="如：4.5"
                value={weight}
                onChange={(e) => setWeight(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
          </div>
          <p className="pt-hint">生日用来算疫苗驱虫的间隔：不满半岁的按幼宠排，不知道的按成年算。</p>
        </div>
      </div>
      <div className="pt-actions">
        <Button block disabled={!d.name.trim() || uploading} loading={busy} onClick={save}>
          {id ? '保存' : '建档案'}
        </Button>
      </div>
    </>
  );
}

/** 档案表单：照片 + 「加一张照片」、各栏标题照常显示，输入框、猫狗/性别选项画成灰块，底部保存按钮 */
function FormSkeleton() {
  const input = <Sk w="100%" h={44} r={12} />;
  return (
    <>
      <Skeleton className="r-scroll pt-scroll">
        <div className="r-card">
          <div className="pt-photo-pick">
            <Sk w={88} h={88} r={26} />
            <Sk w={96} h={15} />
          </div>
          <span className="pt-label" style={{ marginTop: 16 }}>
            名字
          </span>
          {input}
          <span className="pt-label">是什么</span>
          <div className="pt-chips">
            {[44, 44, 58].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
              <Sk key={i} w={w} h={36} r={18} />
            ))}
          </div>
          <span className="pt-label">品种（选填）</span>
          {input}
          <span className="pt-label">性别</span>
          <div className="pt-chips">
            {[58, 58, 72].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
              <Sk key={i} w={w} h={36} r={18} />
            ))}
          </div>
          <div className="pt-two">
            <div>
              <span className="pt-label">生日（选填）</span>
              {input}
            </div>
            <div>
              <span className="pt-label">体重 kg（选填）</span>
              {input}
            </div>
          </div>
          <p className="pt-hint">生日用来算疫苗驱虫的间隔：不满半岁的按幼宠排，不知道的按成年算。</p>
        </div>
      </Skeleton>
      <div className="pt-actions">
        <Sk h={50} r={12} style={{ flex: 1 }} />
      </div>
    </>
  );
}
