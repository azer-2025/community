import { Camera, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  ErrorState,
  NavBar,
  type Photo,
  Sk,
  Skeleton,
  SkText,
  shrinkPhoto,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, checkForm, dayText, getForms, getOptions, uploadPhoto } from '../api';

/**
 * 拍照纠正动作：选动作 → 拍 1～3 张（侧面、全身入镜）→ 直传 → 看图模型给建议。照片看完就删。
 * 实时跟拍纠正（端侧姿态识别）一期不做（D-133）。
 */
export default function Form() {
  const navigate = useNavigate();
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getOptions(), getForms()]));
  const [exercise, setExercise] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [step, setStep] = useState<'' | 'up' | 'look'>('');
  const input = useRef<HTMLInputElement>(null);
  const kept = useRef(photos);
  kept.current = photos;
  useEffect(
    () => () => {
      for (const p of kept.current) URL.revokeObjectURL(p.url);
    },
    [],
  );

  const max = data?.[0].form_photos_max ?? 3;
  const pick = (file: File | undefined) => {
    if (!file) return;
    shrinkPhoto(file).then(
      (p) => setPhotos((list) => [...list, p].slice(0, max)),
      (e: Error) => toast(e.message, 'err'),
    );
  };
  const drop = (i: number) =>
    setPhotos((list) => {
      URL.revokeObjectURL(list[i].url);
      return list.filter((_, j) => j !== i);
    });
  const go = async () => {
    setStep('up');
    try {
      const ids = [];
      for (const p of photos) ids.push(await uploadPhoto(p.blob));
      setStep('look');
      const r = await checkForm(exercise, ids);
      navigate(`${BASE}/form/${r.id}`, { replace: true });
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!data) body = <FormSkeleton />;
  else {
    const [opt, history] = data;
    body = (
      <>
        <p className="ft-tip">
          找人帮忙从侧面拍，全身都要在画面里；可以拍动作的不同阶段（如深蹲蹲到最低时）。实时跟拍纠正以后再做，现在先拍照片看。
        </p>
        <div className="r-card ft-q">
          <h3>练的是哪个动作</h3>
          <div className="ft-chips">
            {opt.form_exercises.map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={exercise === x}
                className={exercise === x ? 'on' : ''}
                onClick={() => setExercise(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <h3>
            拍照 <small>1～{max} 张</small>
          </h3>
          <div className="ft-shots">
            {photos.map((p, i) => (
              <div key={p.url} className="ft-shot">
                <img src={p.url} alt={`第 ${i + 1} 张`} />
                <button type="button" aria-label="删掉这张" onClick={() => drop(i)} disabled={!!step}>
                  <X size={14} strokeWidth={2.6} />
                </button>
              </div>
            ))}
            {photos.length < max && (
              <button type="button" className="ft-shot-add" onClick={() => input.current?.click()}>
                <Camera size={26} strokeWidth={1.6} />
                <span>拍一张</span>
              </button>
            )}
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
          <p className="ft-sub">照片看完就删，不保存。</p>
        </div>
        {history.length > 0 && (
          <>
            <h2 className="r-sec-title">看过的</h2>
            <div className="ft-list">
              {history.map((f) => (
                <Link key={f.id} to={`${BASE}/form/${f.id}`} className="ft-row">
                  <span className="ft-row-tx">
                    <b>{f.exercise}</b>
                    <small>
                      {dayText(f.created_at.slice(0, 10))} ·{' '}
                      {f.advice.visible
                        ? f.advice.fixes.length
                          ? `${f.advice.fixes.length} 处要改`
                          : '动作不错'
                        : '没看清'}
                    </small>
                  </span>
                  <ChevronRight size={18} className="ft-row-go" />
                </Link>
              ))}
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className="r-page ft-page">
      <NavBar title="拍照纠正动作" />
      <div className="r-scroll ft-scroll">{body}</div>
      {!data && !error && (
        <div className="ft-actions">
          <Button block disabled>
            帮我看看
          </Button>
        </div>
      )}
      {data && (
        <div className="ft-actions">
          <Button block disabled={!exercise || !photos.length} loading={!!step} onClick={go}>
            {step === 'up' ? '正在上传…' : step === 'look' ? '教练正在看，十几秒…' : '帮我看看'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 拍照纠正骨架：说明几行、选动作的卡（标题照常、八个动作胶囊、拍照框）、「看过的」一行记录 */
function FormSkeleton() {
  return (
    <Skeleton>
      <SkText widths={['94%', '96%', '40%']} size={15} gap={8} style={{ margin: '14px 20px 0' }} />
      <div className="r-card ft-q">
        <h3>练的是哪个动作</h3>
        <div className="ft-chips">
          {[64, 78, 94, 80, 64, 64, 78, 64].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
            <Sk key={i} w={w} h={40} r={20} className="ft-sk-out" />
          ))}
        </div>
        <h3>
          拍照 <small>1～3 张</small>
        </h3>
        <div className="ft-shots">
          <Sk w="100%" h="auto" r={12} className="ft-sk-out" style={{ aspectRatio: '3 / 4' }} />
        </div>
        <Sk w={160} h={15} style={{ marginTop: 14 }} />
      </div>
      <Sk w={64} h={19} r={6} style={{ margin: '28px 20px 12px' }} />
      <div className="ft-list">
        <div className="ft-row">
          <span className="ft-row-tx ft-sk-col">
            <Sk w={40} h={17} />
            <Sk w={110} h={13} />
          </span>
          <Sk w={18} h={18} r={4} />
        </div>
      </div>
    </Skeleton>
  );
}
