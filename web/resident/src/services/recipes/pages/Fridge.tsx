import { Camera, Check, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Empty,
  ErrorState,
  type Photo,
  Pill,
  Sk,
  Skeleton,
  shrinkPhoto,
  useLoad,
  useToast,
} from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { addFridge, deleteFridge, type FridgeItem, getFridge, type Seen, scanFridge, uploadPhoto } from '../api';

/** 冰箱里有什么：手动加，或拍一张冰箱照片让 AI 认，勾选后加进来。排菜谱时先用这些。 */
export default function Fridge() {
  const [list, reload, error] = useLoad(getFridge);
  const [items, setItems] = useState<FridgeItem[]>();
  const shown = items ?? list;
  const toast = useToast();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);

  const add = () => {
    setBusy(true);
    addFridge([{ name, amount }])
      .then((rows) => {
        setItems(rows);
        setName('');
        setAmount('');
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };
  const remove = (f: FridgeItem) =>
    deleteFridge(f.id).then(
      () => setItems((shown ?? []).filter((x) => x.id !== f.id)),
      (e: Error) => toast(e.message, 'err'),
    );

  return (
    <div className="r-page rc-page bl-page">
      <BillsHeader title="冰箱里有什么" />
      <div className="r-scroll rc-scroll">
        <ScanCard onAdded={setItems} />
        <div className="r-card">
          <span className="rc-label">手动加一样</span>
          <div className="rc-inline">
            <input
              className="rc-input"
              placeholder="食材，如：鸡蛋"
              maxLength={20}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="rc-input"
              placeholder="多少（选填）"
              maxLength={20}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="rc-form-actions">
            <Button kind="ghost" disabled={!name.trim()} loading={busy} onClick={add}>
              <Plus size={18} />
              加进冰箱
            </Button>
          </div>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !shown ? (
          <FridgeSkeleton />
        ) : shown.length === 0 ? (
          <Empty>冰箱里还没记东西</Empty>
        ) : (
          <div className="rc-list">
            {shown.map((f) => (
              <div key={f.id} className="rc-row">
                <div className="rc-row-main">
                  <b>{f.name}</b>
                  <small>
                    {f.amount || '没写多少'}
                    {f.source === 'photo' && ' · 拍照认的'}
                  </small>
                </div>
                <button type="button" className="rc-x" aria-label={`删除${f.name}`} onClick={() => remove(f)}>
                  <Trash2 size={18} />
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="rc-note">吃完了就删掉，下次排菜谱更准。同户家人看到的是同一个冰箱。</p>
      </div>
    </div>
  );
}

function ScanCard({ onAdded }: { onAdded: (rows: FridgeItem[]) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [step, setStep] = useState<'' | 'up' | 'scan' | 'add'>('');
  const [seen, setSeen] = useState<Seen[] | null>(null);
  const [label, setLabel] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const kept = useRef(photo);
  kept.current = photo;
  useEffect(
    () => () => {
      if (kept.current) URL.revokeObjectURL(kept.current.url);
    },
    [],
  );

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const p = await shrinkPhoto(file);
      if (photo) URL.revokeObjectURL(photo.url);
      setPhoto(p);
      setSeen(null);
      setStep('up');
      const id = await uploadPhoto(p.blob);
      setStep('scan');
      const r = await scanFridge(id);
      setSeen(r.items);
      setLabel(r.label);
      setPicked(new Set(r.items.filter((x) => !x.have).map((x) => x.name)));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setStep('');
    }
  };
  const toggle = (n: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  const save = () => {
    if (!seen) return;
    setStep('add');
    addFridge(
      seen.filter((x) => picked.has(x.name)).map(({ name, amount }) => ({ name, amount })),
      'photo',
    )
      .then((rows) => {
        onAdded(rows);
        setSeen(null);
        if (photo) URL.revokeObjectURL(photo.url);
        setPhoto(null);
        toast('加进冰箱了');
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setStep(''));
  };

  return (
    <>
      {photo && (
        <div className="rc-photo">
          <img src={photo.url} alt="冰箱照片" />
        </div>
      )}
      <div className="r-card">
        <div className="rc-title">
          <span>拍冰箱认食材</span>
          {seen && <Pill tone="blue">{label}</Pill>}
        </div>
        {seen ? (
          seen.length === 0 ? (
            <p className="rc-text">没认出食材，换个角度再拍一张，或者手动加。</p>
          ) : (
            <>
              <p className="rc-text">认出了这些，勾上要加进冰箱的（以实物为准）：</p>
              <div className="rc-list" style={{ margin: '12px 0 0' }}>
                {seen.map((x) => (
                  <div key={x.name} className="rc-row">
                    <button type="button" className="rc-rowbtn" onClick={() => toggle(x.name)}>
                      <span className={`rc-check${picked.has(x.name) ? ' on' : ''}`}>
                        {picked.has(x.name) && <Check size={14} />}
                      </span>
                      <span className="rc-row-main">
                        <b>{x.name}</b>
                        <small>
                          {x.amount || '没估出多少'}
                          {x.have && ' · 冰箱里已经有了'}
                        </small>
                      </span>
                    </button>
                  </div>
                ))}
              </div>
              <div className="rc-form-actions">
                <Button disabled={!picked.size} loading={step === 'add'} onClick={save}>
                  加进冰箱（{picked.size} 样）
                </Button>
              </div>
            </>
          )
        ) : (
          <p className="rc-text">打开冰箱拍一张，AI 帮您认出有哪些菜和肉，照片认完就删。</p>
        )}
        <div className="rc-form-actions">
          <Button kind="ghost" loading={step === 'up' || step === 'scan'} onClick={() => input.current?.click()}>
            <Camera size={18} />
            {step === 'up' ? '正在上传…' : step === 'scan' ? '正在认…' : seen ? '再拍一张' : '拍冰箱'}
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
    </>
  );
}

/** 冰箱清单：白卡里一行一样（食材名、多少/拍照认的），右边删除 */
function FridgeSkeleton() {
  return (
    <Skeleton className="rc-list">
      {['20%', '28%', '16%', '24%', '30%', '22%'].map((w) => (
        <div key={w} className="rc-row">
          <div className="rc-row-main">
            <Sk w={w} h={17} r={6} style={{ margin: '4px 0' }} />
            <Sk w="18%" h={12} style={{ marginTop: 8 }} />
          </div>
          <Sk w={18} h={18} r={4} style={{ margin: '0 13px' }} />
        </div>
      ))}
    </Skeleton>
  );
}
