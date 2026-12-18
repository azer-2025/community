import { Camera, ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, type Photo, shrinkPhoto, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { PHOTOS_MAX, scan, uploadPhoto } from '../api';
import { usePatient } from '../patient';
import { BASE } from './Home';

const SLOTS = ['药盒正面', '写着「用法用量」的那面'];

/**
 * 拍药盒（原型 A1-52「拍药盒」）：最多 2 张，先在手机上缩小，再直传、识别（十几秒）。
 * 微信里 capture="environment" 直接打开后摄像头；不想拍也可以从相册选。识别完照片就删（D-108）。
 */
export default function Scan() {
  const { id, qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [photos, setPhotos] = useState<(Photo | null)[]>([null, null]);
  const [step, setStep] = useState<'' | 'up' | 'scan'>('');
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const kept = useRef(photos);
  kept.current = photos;
  useEffect(
    () => () => {
      for (const p of kept.current) if (p) URL.revokeObjectURL(p.url);
    },
    [],
  );

  const pick = (i: number, file: File | undefined) => {
    if (!file) return;
    shrinkPhoto(file).then(
      (p) =>
        setPhotos((list) => {
          const old = list[i];
          if (old) URL.revokeObjectURL(old.url);
          return list.map((x, j) => (j === i ? p : x));
        }),
      (e: Error) => toast(e.message, 'err'),
    );
  };
  const drop = (i: number) =>
    setPhotos((list) => {
      const old = list[i];
      if (old) URL.revokeObjectURL(old.url);
      return list.map((x, j) => (j === i ? null : x));
    });

  const taken = photos.filter((p): p is Photo => p !== null);
  const go = async () => {
    setStep('up');
    try {
      const ids = [];
      for (const p of taken) ids.push(await uploadPhoto(p.blob, id));
      setStep('scan');
      const result = await scan(ids, id);
      navigate(`${BASE}/add${qs}`, { replace: true, state: { scan: result } });
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page bl-page md-page">
      <BillsHeader title="拍药盒" />
      <div className="r-scroll md-scroll">
        <p className="md-tip">拍清楚药名那一面就能认；写着「用法用量」的那面也拍一下，吃法认得更准。说明书也可以拍。</p>
        <div className="md-shots">
          {SLOTS.slice(0, PHOTOS_MAX).map((label, i) => {
            const p = photos[i];
            return (
              <div key={label} className={`md-shot${p ? ' has' : ''}`}>
                {p ? (
                  <>
                    <img src={p.url} alt={label} />
                    <button className="md-shot-x" aria-label="删掉这张" onClick={() => drop(i)} disabled={!!step}>
                      <X size={16} />
                    </button>
                  </>
                ) : (
                  <button className="md-shot-add" onClick={() => inputs.current[i]?.click()}>
                    {i === 0 ? <Camera size={30} strokeWidth={1.6} /> : <ImagePlus size={30} strokeWidth={1.6} />}
                    <span>{label}</span>
                    {i === 1 && <small>选拍</small>}
                  </button>
                )}
                <input
                  ref={(el) => {
                    inputs.current[i] = el;
                  }}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => {
                    pick(i, e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            );
          })}
        </div>
        <p className="md-sub md-pad">反光、太糊认不出来的，可以重拍，也可以手动填。照片认完就删，不保存。</p>
      </div>
      <div className="md-actions">
        <Button kind="ghost" disabled={!!step} onClick={() => navigate(`${BASE}/add${qs}`, { replace: true })}>
          手动填
        </Button>
        <Button disabled={!taken.length} loading={!!step} onClick={go}>
          {step === 'up' ? '正在上传…' : step === 'scan' ? '正在认药盒…' : '开始识别'}
        </Button>
      </div>
    </div>
  );
}
