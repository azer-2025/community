import { Camera, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, type Photo, Pill, shrinkPhoto, useToast } from '../../../components';
import { BASE, type Prefill, scan, uploadPhoto } from '../api';
import { NavBar } from '../ChronicNavBar';
import { usePatient } from '../patient';

/**
 * 拍血压计 / 血糖仪屏幕：拍 1 张，先在手机上缩小，再直传、识别（几秒到十几秒）。
 * 认出来的读数只是草稿，带到「记一笔」页让居民核对后再保存；照片认完就删。
 */
export default function Scan() {
  const { id, amp } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [step, setStep] = useState<'' | 'up' | 'scan'>('');
  const [missed, setMissed] = useState(false);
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
    setMissed(false);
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
      const fileId = await uploadPhoto(photo.blob, id);
      setStep('scan');
      const got = await scan([fileId]);
      setStep('');
      if (!got.readable || !got.device) {
        setMissed(true);
        return;
      }
      const prefill: Prefill =
        got.device === 'bp'
          ? { kind: 'bp', value: got.systolic, value2: got.diastolic, pulse: got.pulse, source: 'photo' }
          : { kind: 'glucose', value: got.glucose, source: 'photo' };
      navigate(`${BASE}/add?kind=${prefill.kind}${amp}`, { replace: true, state: { prefill } });
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page cr-page">
      <NavBar title="拍血压计" />
      <div className="r-scroll cr-scroll">
        <p className="cr-tip">量完把手机对准血压计或血糖仪的屏幕拍一张，正对着拍、别反光，数字拍清楚就能认出来。</p>
        <div className={`cr-shot${photo ? ' has' : ''}`}>
          {photo ? (
            <img src={photo.url} alt="屏幕照片" />
          ) : (
            <button type="button" className="cr-shot-add" onClick={() => input.current?.click()}>
              <Camera size={34} strokeWidth={1.6} />
              <span>拍屏幕</span>
            </button>
          )}
        </div>
        {photo && !step && (
          <button type="button" className="cr-link" onClick={() => input.current?.click()}>
            <RotateCw size={18} />
            重拍一张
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
        {missed && (
          <div className="cr-miss" role="alert">
            <Emoji e="⚠️" size={19} />
            <div>
              <b>这张没认出来</b>
              <p>可能是反光、太糊，或者拍的不是血压计、血糖仪的屏幕。可以重拍一张，也可以手动填。</p>
            </div>
          </div>
        )}
        <p className="cr-ai">
          <Pill tone="blue">AI 识别</Pill>
          认出来的数请对照屏幕核对，改好再保存。照片认完就删，不保存。
        </p>
      </div>
      <div className="cr-actions cr-actions-2">
        <Button kind="ghost" disabled={!!step} onClick={() => navigate(`${BASE}/add?kind=bp${amp}`, { replace: true })}>
          手动填
        </Button>
        <Button disabled={!photo} loading={!!step} onClick={go}>
          {step === 'up' ? '正在上传…' : step === 'scan' ? '正在认数字…' : '开始识别'}
        </Button>
      </div>
    </div>
  );
}
