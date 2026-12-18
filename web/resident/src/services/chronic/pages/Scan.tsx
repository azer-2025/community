import {
  AlertCircle,
  Camera,
  Focus,
  ImagePlus,
  RotateCw,
  Scan as ScanIcon,
  ShieldCheck,
  SunMedium,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, type Photo, shrinkPhoto, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, type Prefill, scan, uploadPhoto } from '../api';
import { usePatient } from '../patient';

/**
 * 拍血压计 / 血糖仪屏幕：拍 1 张，先在手机上缩小，再直传、识别（几秒到十几秒）。
 * 认出来的读数只是草稿，带到「记一笔」页让居民核对后再保存；照片认完就删。
 */
export default function Scan() {
  const { id, amp } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const camInput = useRef<HTMLInputElement>(null);
  const albumInput = useRef<HTMLInputElement>(null);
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
    <div className="r-page cr-page bl-page">
      <BillsHeader title="拍血压计" />
      <div className="r-scroll cr-scroll is-scan">
        {/* 液态玻璃取景器主卡 */}
        <section className="cr-scan-card cr-a-in">
          <div className={`cr-scan-frame${photo ? ' has-photo' : ''}${step ? ' is-scanning' : ''}`}>
            <span className="cr-scan-c is-tl" aria-hidden="true" />
            <span className="cr-scan-c is-tr" aria-hidden="true" />
            <span className="cr-scan-c is-bl" aria-hidden="true" />
            <span className="cr-scan-c is-br" aria-hidden="true" />
            {step && <span className="cr-scan-beam" aria-hidden="true" />}

            {photo ? (
              <>
                <img src={photo.url} alt="仪器屏幕照片" />
                {!step && (
                  <button type="button" className="cr-scan-retake" onClick={() => camInput.current?.click()}>
                    <RotateCw size={14} strokeWidth={2.4} aria-hidden="true" />
                    重拍
                  </button>
                )}
              </>
            ) : (
              <div className="cr-scan-empty">
                <button
                  type="button"
                  className="cr-scan-trigger"
                  onClick={() => camInput.current?.click()}
                  aria-label="拍摄仪器屏幕"
                >
                  <span className="cr-scan-cam" aria-hidden="true">
                    <Camera size={28} strokeWidth={1.85} />
                  </span>
                  <b>轻点拍摄仪器屏幕</b>
                  <small>支持血压计 · 血糖仪</small>
                </button>
                <button type="button" className="cr-scan-album" onClick={() => albumInput.current?.click()}>
                  <ImagePlus size={14} strokeWidth={2.2} aria-hidden="true" />
                  从相册选
                </button>
              </div>
            )}
          </div>

          <div className="cr-scan-tips">
            <span className="cr-scan-tip">
              <ScanIcon size={13} strokeWidth={2.2} aria-hidden="true" />
              正对屏幕
            </span>
            <span className="cr-scan-tip">
              <SunMedium size={13} strokeWidth={2.2} aria-hidden="true" />
              避开反光
            </span>
            <span className="cr-scan-tip">
              <Focus size={13} strokeWidth={2.2} aria-hidden="true" />
              数字清晰
            </span>
          </div>
        </section>

        <input
          ref={camInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={albumInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {missed && (
          <div className="cr-scan-miss cr-a-in" role="alert">
            <span className="cr-scan-miss-ic" aria-hidden="true">
              <AlertCircle size={18} strokeWidth={2.2} />
            </span>
            <div>
              <b>这张没认出来</b>
              <p>可能是反光、太糊，或不是血压计、血糖仪的屏幕。可以重拍一张，也可以直接手动填。</p>
            </div>
          </div>
        )}

        <div className="cr-scan-ai cr-a-in">
          <span className="cr-scan-ai-pill">
            <ShieldCheck size={13} strokeWidth={2.3} aria-hidden="true" />
            AI 识别
          </span>
          <p>认出来的数会先带到「记一笔」供您对照屏幕核对。照片识别完即自动删除，不保存原图。</p>
        </div>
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
