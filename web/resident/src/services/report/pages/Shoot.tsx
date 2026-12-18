import { Camera, ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, type Photo, shrinkPhoto, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, createReport, getReports, uploadPage } from '../api';
import { usePatient } from '../patient';

/** 解读时一句句换着说，几十秒里让人知道还在干活 */
const STEPS = [
  '正在认报告上的字…',
  '正在整理每项指标…',
  '正在对照参考范围…',
  '正在用大白话写解释…',
  '快好了，再等一下…',
];

/**
 * 拍报告：一次最多 pages_max 页（多页体检报告一页一张），先在手机上缩小，再直传、识别、解读（几十秒）。
 * 照片认完就删，只留解读结果。
 */
export default function Shoot() {
  const { id, qs } = usePatient();
  const [params] = useSearchParams();
  const albumFirst = params.get('mode') === 'album';
  const navigate = useNavigate();
  const toast = useToast();
  const [list] = useLoad(() => getReports(id), [id]);
  const max = list?.pages_max ?? 6;
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [step, setStep] = useState<'' | 'up' | 'read'>('');
  const [tick, setTick] = useState(0);
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const kept = useRef(photos);
  kept.current = photos;
  useEffect(
    () => () => {
      for (const p of kept.current) URL.revokeObjectURL(p.url);
    },
    [],
  );
  useEffect(() => {
    if (step !== 'read') return;
    setTick(0);
    const t = window.setInterval(() => setTick((n) => Math.min(n + 1, STEPS.length - 1)), 7000);
    return () => window.clearInterval(t);
  }, [step]);

  const pick = async (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    const room = max - photos.length;
    if (files.length > room) toast(`最多 ${max} 页，多选的没加上`, 'err');
    for (const f of files.slice(0, room)) {
      try {
        const p = await shrinkPhoto(f);
        setPhotos((list) => [...list, p]);
      } catch (e) {
        toast((e as Error).message, 'err');
      }
    }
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
      for (const p of photos) ids.push(await uploadPage(p.blob, id));
      setStep('read');
      const r = await createReport(ids, id);
      navigate(`${BASE}/r/${r.id}${qs}`, { replace: true });
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page rp-page bl-page">
      <BillsHeader title="拍报告" />
      <div className="r-scroll rp-scroll is-shoot">
        <div className="rp-a-prog">
          <div className="rp-a-prog-top">
            <span>已选页面</span>
            <b>
              {photos.length} / {max} 页
            </b>
          </div>
          <div className="rp-a-prog-track" aria-hidden="true">
            <div
              className="rp-a-prog-fill"
              style={{ width: `${Math.min(100, (photos.length / Math.max(max, 1)) * 100)}%` }}
            />
          </div>
        </div>
        <p className="rp-tip">
          把报告放平、光线亮一点，一页拍一张，字要拍清楚。多页的体检报告可以一次拍 {max} 页，有指标和结果的那几页就行。
        </p>
        <div className="rp-shots">
          {photos.map((p, i) => (
            <div key={p.url} className="rp-shot">
              <img src={p.url} alt={`第 ${i + 1} 页`} />
              <span className="rp-shot-no">第 {i + 1} 页</span>
              <button
                type="button"
                className="rp-shot-x"
                aria-label="删掉这页"
                onClick={() => drop(i)}
                disabled={!!step}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {photos.length < max && (
            <>
              <button
                type="button"
                className={`rp-shot-add${!albumFirst ? ' is-focus' : ''}`}
                onClick={() => camera.current?.click()}
                disabled={!!step}
              >
                <Camera size={28} strokeWidth={1.6} />
                <span>拍一页</span>
              </button>
              <button
                type="button"
                className={`rp-shot-add${albumFirst ? ' is-focus' : ''}`}
                onClick={() => album.current?.click()}
                disabled={!!step}
              >
                <ImagePlus size={28} strokeWidth={1.6} />
                <span>从相册选</span>
              </button>
            </>
          )}
        </div>
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => pick(e.target)}
        />
        <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target)} />
        {step === 'read' && (
          <div className="r-card rp-wait" role="status">
            <span className="r-spinner" />
            <div>
              <b>{STEPS[tick]}</b>
              <small>一般要半分钟左右，请别离开这个页面</small>
            </div>
          </div>
        )}
        <p className="rp-note">照片识别完就删，不保存。解读由 AI 生成，仅供参考，不替代医生诊断。</p>
      </div>
      <div className="rp-actions">
        <Button block disabled={!photos.length} loading={!!step} onClick={go}>
          {step === 'up' ? '正在上传…' : step === 'read' ? '正在解读…' : `开始解读（${photos.length} 页）`}
        </Button>
      </div>
    </div>
  );
}
