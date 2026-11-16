import { Camera, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, NavBar, type Photo, shrinkPhoto, useToast } from '../../../components';
import { BASE, scanReceipt, uploadPhoto } from '../api';

/** 拍小票：缩小 → 直传 → 识别（几秒到十几秒）→ 到「核对小票」预填好，居民核对后才记。照片认完就删。 */
export default function Scan() {
  const navigate = useNavigate();
  const toast = useToast();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [step, setStep] = useState<'' | 'up' | 'scan'>('');
  const input = useRef<HTMLInputElement>(null);
  const kept = useRef(photo);
  kept.current = photo;
  useEffect(
    () => () => {
      if (kept.current) URL.revokeObjectURL(kept.current.url);
    },
    [],
  );

  const pick = (file: File | undefined) => {
    if (!file) return;
    shrinkPhoto(file).then(
      (p) =>
        setPhoto((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return p;
        }),
      (e: Error) => toast(e.message, 'err'),
    );
  };

  const go = async () => {
    if (!photo) return;
    setStep('up');
    try {
      const id = await uploadPhoto(photo.blob);
      setStep('scan');
      const receipt = await scanReceipt(id);
      navigate(`${BASE}/add`, { replace: true, state: { receipt } });
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page lg-page">
      <NavBar title="拍小票" />
      <div className="r-scroll lg-scroll">
        <div className="lg-shot">
          {photo ? (
            <>
              <img src={photo.url} alt="小票" />
              <button
                type="button"
                className="x"
                aria-label="重拍"
                disabled={!!step}
                onClick={() => {
                  URL.revokeObjectURL(photo.url);
                  setPhoto(null);
                }}
              >
                <X size={18} />
              </button>
            </>
          ) : (
            <button type="button" className="add" onClick={() => input.current?.click()}>
              <Camera size={36} strokeWidth={1.6} />
              <span>拍一张购物小票</span>
            </button>
          )}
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
        <ol className="lg-steps">
          <li>超市小票、外卖单、发票都能拍，把总金额那一段拍清楚</li>
          <li>AI 认出商家、金额、日期和分类，您核对后再记</li>
          <li>照片认完就删，不保存</li>
        </ol>
      </div>
      <div className="lg-actions">
        <Button kind="ghost" disabled={!!step} onClick={() => navigate(`${BASE}/add`, { replace: true })}>
          手动记
        </Button>
        <Button disabled={!photo} loading={!!step} onClick={go}>
          {step === 'up' ? '正在上传…' : step === 'scan' ? '正在认小票…' : '开始识别'}
        </Button>
      </div>
    </div>
  );
}
