import { Camera, ChevronRight, Image as PhotoIcon, ReceiptText, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, type Photo, shrinkPhoto } from '../../../components';
import { BASE, scanReceipt, uploadPhoto } from '../api';
import { NavBar } from './ReceiptNavBar';

type Stage = 'prepare' | 'upload' | 'scan';
const progress = { prepare: '正在处理照片…', upload: '正在上传…', scan: 'AI 正在识别小票…' };

/** 两个原生文件入口，不要求网页相机权限。选择只在设备上预览，用户点击识别后再上传。 */
export default function Scan() {
  const navigate = useNavigate();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const busy = !!stage;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const pick = async (file?: File) => {
    if (!file || active.current) return;
    const op = new AbortController();
    active.current = op;
    setStage('prepare');
    setPhoto(null);
    setError('');
    try {
      const next = await shrinkPhoto(file);
      if (op.signal.aborted) URL.revokeObjectURL(next.url);
      else setPhoto(next);
    } catch {
      if (!op.signal.aborted) setError('照片打不开，请重新拍摄或选择 JPG、PNG 图片。');
    } finally {
      active.current = null;
      if (!op.signal.aborted) setStage(null);
    }
  };

  const recognize = async () => {
    if (!photo || active.current) return;
    const op = new AbortController();
    active.current = op;
    setError('');
    setStage('upload');
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      op.abort();
    }, 120_000);
    try {
      const fileId = await uploadPhoto(photo.blob, op.signal);
      if (op.signal.aborted) return;
      setStage('scan');
      const receipt = await scanReceipt(fileId, op.signal);
      if (op.signal.aborted) return;
      if (!receipt?.id || !receipt.result?.readable || !Array.isArray(receipt.result.items)) {
        setError('没看清这张小票。请拍清商家和实付金额，或手动记一笔。');
        return;
      }
      navigate(BASE + '/scan/review/' + receipt.id, { replace: true });
    } catch (e) {
      if (!op.signal.aborted) setError(e instanceof Error && e.message ? e.message : '识别失败，请重试或手动记一笔。');
    } finally {
      window.clearTimeout(timer);
      active.current = null;
      if (timedOut) setError('识别超时，还没有入账。请稍后重试或手动记一笔。');
      if (!op.signal.aborted || timedOut) setStage(null);
    }
  };

  const picker = (camera: boolean) => {
    const caption = camera ? (photo ? '重拍' : '拍摄小票') : photo ? '重新选择' : '从相册选取';
    const Icon = camera ? Camera : PhotoIcon;
    return (
      <label className={camera ? 'lg-pick camera' : 'lg-pick'} aria-disabled={busy}>
        <Icon size={21} aria-hidden="true" />
        {caption}
        <input
          type="file"
          accept="image/*"
          capture={camera ? 'environment' : undefined}
          aria-label={caption}
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            void pick(file);
          }}
        />
      </label>
    );
  };

  return (
    <div className="r-page lg-page lg-capture">
      <NavBar title="拍小票" />
      <div className="r-scroll">
        <div className="lg-capture-content">
          {photo ? (
            <div className="lg-capture-preview">
              <img src={photo.url} alt="已选小票预览" />
              <button
                type="button"
                aria-label="移除照片"
                disabled={busy}
                onClick={() => {
                  setPhoto(null);
                  setError('');
                }}
              >
                <X size={18} />
              </button>
            </div>
          ) : (
            <div className="lg-capture-intro">
              <div className="lg-capture-art" aria-hidden="true">
                <ReceiptText size={60} strokeWidth={1.45} />
              </div>
              <h2>拍张小票，轻松记账</h2>
              <p>拍清商家、日期和实付金额即可</p>
            </div>
          )}
          <div className={photo ? 'lg-pickers compact' : 'lg-pickers'}>
            {picker(true)}
            {picker(false)}
          </div>
          {error && (
            <p className="lg-capture-error" role="alert">
              {error}
            </p>
          )}
          {photo && (
            <Button block loading={busy} disabled={busy} onClick={recognize}>
              {stage ? progress[stage] : error ? '重新识别' : '开始识别'}
            </Button>
          )}
          <p className="lg-capture-note" role="status">
            {stage ? (
              photo ? (
                '请保持页面打开'
              ) : (
                progress[stage]
              )
            ) : (
              <>
                <ShieldCheck size={16} aria-hidden="true" />
                {photo ? '点击识别才上传，核对后再入账' : 'AI 识别并分类，确认后才入账'}
              </>
            )}
          </p>
          <button
            type="button"
            className="lg-capture-manual"
            disabled={busy}
            onClick={() => navigate(`${BASE}/add`, { replace: true })}
          >
            手动记一笔 <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
