import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Empty,
  ErrorState,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import {
  addCare,
  BASE,
  type CareKind,
  dayText,
  deleteCare,
  deletePet,
  dueText,
  getMeta,
  getPet,
  type Meta,
  nextDate,
  todayCn,
} from '../api';
import { PetAvatar } from '../parts';

/** 宠物档案：快到期的、疫苗驱虫记录；记一次（下次时间按规则先排好，可改）；改档案、删除。 */
export default function PetDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [pet, reload, error] = useLoad(() => getPet(id), [id]);
  const [meta] = useLoad(getMeta);
  const [adding, setAdding] = useState(false);

  const removePet = () => {
    if (!pet || !window.confirm(`删掉「${pet.name}」的档案？疫苗驱虫提醒也会停掉。`)) return;
    deletePet(id).then(
      () => navigate(BASE, { replace: true }),
      (e: Error) => toast(e.message, 'err'),
    );
  };
  const removeCare = (careId: number) => {
    if (!window.confirm('删掉这条记录？')) return;
    deleteCare(careId).then(reload, (e: Error) => toast(e.message, 'err'));
  };

  return (
    <div className="r-page pt-page">
      <NavBar
        title={pet?.name ?? '宠物档案'}
        right={
          pet && (
            <Link to={`${BASE}/pet/${id}/edit`} className="pt-x" aria-label="改档案">
              <Pencil size={20} />
            </Link>
          )
        }
      />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !pet ? (
        <PetSkeleton />
      ) : (
        <>
          <div className="r-scroll pt-scroll">
            <div className="pt-head">
              <PetAvatar species={pet.species} src={pet.photo} large />
              <div>
                <h2>{pet.name}</h2>
                <p>
                  {[pet.species_name, pet.breed, pet.gender && meta?.genders[pet.gender]].filter(Boolean).join(' · ')}
                </p>
                <p>
                  {[pet.age && `${pet.age}`, pet.weight_kg && `${pet.weight_kg} kg`].filter(Boolean).join(' · ') ||
                    '没填生日和体重'}
                </p>
              </div>
            </div>
            {adding && meta ? (
              <CareForm
                petId={id}
                meta={meta}
                onDone={() => {
                  setAdding(false);
                  reload();
                }}
                onCancel={() => setAdding(false)}
              />
            ) : (
              pet.due.length > 0 && (
                <div className="r-card">
                  <div className="pt-title">该做了</div>
                  <div className="pt-due">
                    {pet.due.map((d) => (
                      <div key={d.kind} className={`pt-due-row${d.overdue ? ' over' : ''}`}>
                        <b>
                          {d.kind_name}
                          {d.name && `（${d.name}）`}
                        </b>
                        <small>
                          {dayText(d.next_on)} {dueText(d.days_left)}
                        </small>
                      </div>
                    ))}
                  </div>
                </div>
              )
            )}
            <h3 className="r-sec-title">疫苗驱虫记录</h3>
            {pet.cares.length === 0 ? (
              <Empty>还没记过，打过疫苗、驱过虫就记一下</Empty>
            ) : (
              <div className="pt-list">
                {pet.cares.map((c) => (
                  <div key={c.id} className="pt-row">
                    <div className="pt-row-main">
                      <b>
                        {c.kind_name}
                        {c.name && ` · ${c.name}`}
                      </b>
                      <small>
                        {dayText(c.done_on)}做的
                        {c.next_on && `，下次 ${dayText(c.next_on)}`}
                      </small>
                    </div>
                    {c.days_left !== null && c.days_left < 0 && <Pill tone="gray">已过</Pill>}
                    <button type="button" className="pt-x" aria-label="删除记录" onClick={() => removeCare(c.id)}>
                      <Trash2 size={18} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <p className="pt-note">
              下次时间按常见间隔排：疫苗一年一次，体内驱虫三个月、体外驱虫一个月一次；不满半岁的间隔更短。以宠物医院说的为准。
            </p>
          </div>
          {!adding && (
            <div className="pt-actions">
              <Button kind="ghost" onClick={removePet}>
                删除档案
              </Button>
              <Button onClick={() => setAdding(true)}>
                <Plus size={20} />
                记一次
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CareForm({
  petId,
  meta,
  onDone,
  onCancel,
}: {
  petId: string;
  meta: Meta;
  onDone: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<CareKind>('vaccine');
  const [name, setName] = useState('');
  const [done, setDone] = useState(todayCn());
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!done) return;
    let alive = true;
    nextDate(petId, kind, done).then(
      (r) => alive && setNext(r.next_on),
      () => alive && setNext(''),
    );
    return () => {
      alive = false;
    };
  }, [petId, kind, done]);
  const save = () => {
    setBusy(true);
    addCare(petId, { kind, name, done_on: done, next_on: next }).then(
      () => {
        toast('记好了');
        onDone();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-card">
      <span className="pt-label">做了什么</span>
      <AppleChipGroup
        options={(Object.keys(meta.care_kinds) as CareKind[]).map((k) => ({
          value: k,
          label: meta.care_kinds[k],
        }))}
        value={kind}
        onChange={setKind}
        ariaLabel="选择护理项目类型"
        variant="chips"
        layout="wrap"
      />
      <label className="pt-label" htmlFor="pt-care-name">
        名称（选填）
      </label>
      <input
        id="pt-care-name"
        className="pt-input"
        maxLength={20}
        placeholder={kind === 'vaccine' ? '如：猫三联、狂犬疫苗' : '如：大宠爱、拜宠清'}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="pt-two">
        <div>
          <label className="pt-label" htmlFor="pt-done">
            哪天做的
          </label>
          <input
            id="pt-done"
            className="pt-input"
            type="date"
            max={todayCn()}
            value={done}
            onChange={(e) => setDone(e.target.value)}
          />
        </div>
        <div>
          <label className="pt-label" htmlFor="pt-next">
            下次（可改）
          </label>
          <input id="pt-next" className="pt-input" type="date" value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
      </div>
      <div className="pt-form-actions">
        <Button kind="ghost" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button onClick={save} loading={busy} disabled={!done}>
          记下来
        </Button>
      </div>
    </div>
  );
}

/** 宠物档案：大头像 + 名字 + 两行资料、「该做了」提醒卡、记录标题和三行记录、底部两个按钮 */
function PetSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll pt-scroll">
        <div className="pt-head">
          <Sk w={88} h={88} r={26} />
          <div style={{ flex: 1 }}>
            <Sk w="36%" h={26} r={8} />
            <Sk w="64%" h={14} style={{ marginTop: 10 }} />
            <Sk w="42%" h={14} style={{ marginTop: 8 }} />
          </div>
        </div>
        <div className="r-card">
          <div className="pt-title">
            <Sk w={56} h={17} r={6} />
          </div>
          <div className="pt-due">
            <div className="pt-due-row pt-sk-due">
              <Sk w="44%" h={15} r={5} />
              <Sk w={84} h={13} style={{ marginLeft: 'auto' }} />
            </div>
          </div>
        </div>
        <h3 className="r-sec-title">疫苗驱虫记录</h3>
        <div className="pt-list">
          {['48%', '40%', '54%'].map((w) => (
            <div key={w} className="pt-row">
              <div className="pt-row-main">
                <Sk w={w} h={16} r={5} />
                <Sk w="62%" h={12} style={{ marginTop: 7 }} />
              </div>
              <Sk w={18} h={18} r={4} style={{ margin: '0 13px' }} />
            </div>
          ))}
        </div>
      </Skeleton>
      <div className="pt-actions">
        <Sk h={50} r={12} style={{ flex: 1 }} />
        <Sk h={50} r={12} style={{ flex: 1 }} />
      </div>
    </>
  );
}
