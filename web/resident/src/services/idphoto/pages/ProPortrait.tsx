import { Camera, ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { uploadPhoto } from '../../../api/uploads';
import { Button } from '../../../components';
import { type Photo, shrinkPhoto } from '../../../components/photo';
import { BASE, createWork, type Meta } from '../api';

export default function ProPortrait({ meta }: { meta: Meta }) {
  const nav = useNavigate();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const url = useRef('');
  const pending = useRef(false);
  const fileRef = useRef<{ blob: Blob; id: number } | null>(null);
  const [photo, setPhoto] = useState<Photo>();
  const [outfit, setOutfit] = useState(Object.keys(meta.outfits)[0]);
  const [phase, setPhase] = useState<'reading' | 'uploading' | 'sending'>();
  const [error, setError] = useState('');
  const [percent, setPercent] = useState(0);

  useEffect(
    () => () => {
      version.current += 1;
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );

  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || pending.current) return;
    const rev = ++version.current;
    setError('');
    setPhase('reading');
    try {
      const next = await shrinkPhoto(file, {
        check: (w, h) => {
          if (Math.min(w, h) * Math.min(1, 2048 / Math.max(w, h)) < 400) {
            throw new Error('照片短边至少需要 400 像素，请换一张清晰的正脸照。');
          }
        },
      });
      if (rev !== version.current) {
        URL.revokeObjectURL(next.url);
        return;
      }
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = next.url;
      fileRef.current = null;
      setPhoto(next);
    } catch (e) {
      if (rev === version.current) setError(e instanceof Error ? e.message : '照片打不开，请换一张。');
    } finally {
      if (rev === version.current) setPhase(undefined);
    }
  };
  const remove = () => {
    version.current += 1;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = '';
    fileRef.current = null;
    setPhoto(undefined);
    setError('');
  };

  const blocked = !meta.ready ? '生成暂不可用' : meta.left_today <= 0 ? '今天的次数已用完' : '';
  const submit = async () => {
    if (pending.current || phase || blocked || !photo || !outfit) return;
    pending.current = true;
    const rev = version.current;
    setError('');
    try {
      let id = fileRef.current?.blob === photo.blob ? fileRef.current.id : undefined;
      if (id === undefined) {
        setPercent(0);
        setPhase('uploading');
        id = (
          await uploadPhoto(photo.blob, (n) => {
            if (rev === version.current) setPercent(n);
          })
        ).id;
        if (rev !== version.current) return;
        fileRef.current = { blob: photo.blob, id };
      }
      setPhase('sending');
      const work = await createWork({ file_id: id, kind: 'pro', outfit });
      if (rev === version.current) nav(`${BASE}/work/${work.id}`, { replace: true });
    } catch (e) {
      if (rev === version.current) setError(e instanceof Error ? e.message : '没能开始生成，请重试。');
    } finally {
      pending.current = false;
      if (rev === version.current) setPhase(undefined);
    }
  };
  const progress =
    phase === 'reading' ? '正在读取照片…' : phase === 'uploading' ? `正在上传 ${percent}%` : '正在提交生成…';

  return (
    <>
      <div className="r-scroll ip-scroll">
        <h2 className="ip-h2">服装</h2>
        <fieldset className="ip-bgs ip-outfits" aria-label="服装">
          {Object.entries(meta.outfits).map(([key, name]) => (
            <button
              key={key}
              type="button"
              className="text"
              aria-pressed={outfit === key}
              disabled={!!phase}
              onClick={() => setOutfit(key)}
            >
              {name}
            </button>
          ))}
        </fieldset>
        <p className="ip-note left">浅灰背景、柔和打光，生成 3:4 职业头像。</p>
        <h2 className="ip-h2">自拍</h2>
        <div className="ip-card ip-pro-photo">
          {photo && (
            <div className="ip-pro-preview">
              <img src={photo.url} alt="自拍预览，尚未生成" />
              <button type="button" className="ip-pro-clear" aria-label="移除自拍" disabled={!!phase} onClick={remove}>
                <X size={17} />
              </button>
            </div>
          )}
          <div className="ip-pro-pick">
            <Button kind="ghost" disabled={!!phase} onClick={() => camera.current?.click()}>
              <Camera size={18} aria-hidden="true" /> 拍自拍
            </Button>
            <Button kind="ghost" disabled={!!phase} onClick={() => album.current?.click()}>
              <ImagePlus size={18} aria-hidden="true" /> {photo ? '换一张' : '从相册选'}
            </Button>
          </div>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="user"
            aria-label="拍自拍文件"
            hidden
            onChange={(e) => void choose(e.currentTarget)}
          />
          <input
            ref={album}
            type="file"
            accept="image/*"
            aria-label="相册自拍文件"
            hidden
            onChange={(e) => void choose(e.currentTarget)}
          />
          <p>正脸、露出肩膀，光线尽量均匀。</p>
          {phase && <p role="status">{progress}</p>}
          {error && (
            <p className="ip-pro-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <p className="ip-note left" role={blocked ? 'status' : undefined}>
          {!meta.ready
            ? '图像服务未配置。目前只能在本机预览，不能上传或生成。'
            : meta.left_today <= 0
              ? '本日次数已用完，仍可预览，不会上传。'
              : '点击开始生成后才会上传，并交由阿里云百炼处理。成片带「AI 生成」标识。今天还可生成 ' +
                meta.left_today +
                ' 张。'}
        </p>
      </div>
      <div className="ip-bar">
        <Button
          block
          loading={phase === 'uploading' || phase === 'sending'}
          disabled={!!blocked || !photo || !outfit || !!phase}
          onClick={() => void submit()}
        >
          {blocked || '开始生成'}
        </Button>
      </div>
    </>
  );
}
