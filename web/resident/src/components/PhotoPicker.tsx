/**
 * 拍照组件（A3-22，D-129）：拍照 / 从相册选、选完马上在后台传、缩略图上看进度、点开看大图、删掉、最多 max 张。
 *
 *   const photos = usePhotoPicker(6);
 *   <PhotoPicker picker={photos} />
 *   提交时：photos.busy 为 true 先别提交；photos.ids 是传好的 file_id
 *
 * 手机上先缩到长边 2048 再传（shrinkPhoto），中台再压成大图和缩略图。传失败的点一下重传。
 */
import { Camera, ChevronLeft, ChevronRight, ImagePlus, Images, RotateCw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../api/client';
import { uploadPhoto } from '../api/uploads';
import { shrinkPhoto } from './photo';
import { useToast } from './Toast';
import './photo-picker.css';

export interface Shot {
  key: number;
  /** 手机上的预览（object URL） */
  preview: string;
  blob?: Blob;
  state: 'uploading' | 'done' | 'error';
  percent: number;
  fileId?: number;
  error?: string;
}

let seq = 0;

export function usePhotoPicker(max = 6, { upload = true } = {}) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [preparing, setPreparing] = useState(false);
  const alive = useRef(true);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const u of urls.current) URL.revokeObjectURL(u);
    };
  }, []);

  const patch = (key: number, change: Partial<Shot>) =>
    alive.current && setShots((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));

  const send = (key: number, blob: Blob) => {
    patch(key, { state: 'uploading', percent: 0, error: undefined });
    uploadPhoto(blob, (percent) => patch(key, { percent: Math.min(percent, 99) })).then(
      (p) => patch(key, { state: 'done', percent: 100, fileId: p.id }),
      (e) => patch(key, { state: 'error', error: e instanceof ApiError ? e.message : '照片没传上去，点一下重传' }),
    );
  };

  /** 加几张：超出的不要，返回没加进去的张数。手机上缩图是异步的，名额先占上，连着选两次也不会超 */
  const reserved = useRef(0);
  const add = async (files: File[]): Promise<number> => {
    const taken = files.slice(0, Math.max(max - shots.length - reserved.current, 0));
    let pending = taken.length;
    if (!pending) return files.length;
    reserved.current += pending;
    setPreparing(true);
    try {
      for (const file of taken) {
        const { blob, url } = await shrinkPhoto(file);
        reserved.current -= 1;
        pending -= 1;
        if (!alive.current) {
          URL.revokeObjectURL(url);
          return 0;
        }
        urls.current.add(url);
        const key = ++seq;
        setShots((list) => [
          ...list,
          { key, preview: url, blob, state: upload ? 'uploading' : 'done', percent: upload ? 0 : 100 },
        ]);
        if (upload) send(key, blob);
      }
    } finally {
      reserved.current -= pending;
      if (alive.current) setPreparing(reserved.current > 0);
    }
    return files.length - taken.length;
  };

  const remove = (key: number) => {
    const shot = shots.find((s) => s.key === key);
    if (shot) {
      URL.revokeObjectURL(shot.preview);
      urls.current.delete(shot.preview);
    }
    setShots((list) => list.filter((s) => s.key !== key));
  };

  const retry = (key: number) => {
    const shot = shots.find((s) => s.key === key);
    if (upload && shot?.blob) send(key, shot.blob);
  };

  const clear = () => {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    setShots([]);
  };

  return {
    shots,
    max,
    add,
    remove,
    retry,
    clear,
    /** 还有正在压缩或未传完的照片 */
    busy: preparing || shots.some((s) => s.state === 'uploading'),
    /** 有传失败的 */
    failed: shots.some((s) => s.state === 'error'),
    ids: shots.flatMap((s) => (s.fileId ? [s.fileId] : [])),
  };
}

export type PhotoPickerState = ReturnType<typeof usePhotoPicker>;

export function PhotoPicker({
  picker,
  hint = '拍清楚坏的地方，最多 6 张',
}: {
  picker: PhotoPickerState;
  hint?: string;
}) {
  const { shots, max } = picker;
  const toast = useToast();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);

  const pick = async (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = ''; // 同一张删了再选也能触发
    if (!files.length) return;
    try {
      const left = await picker.add(files);
      if (left > 0) toast(`最多 ${max} 张，多选的 ${left} 张没加上`);
    } catch (e) {
      toast(e instanceof Error ? e.message : '这张照片打不开，请换一张');
    }
  };

  const open = (how: 'camera' | 'album') => {
    setChoosing(false);
    (how === 'camera' ? camera : album).current?.click();
  };

  return (
    <div className="pp">
      <div className="pp-grid">
        {shots.map((s, i) => (
          <div key={s.key} className={`pp-tile ${s.state}`}>
            <button
              type="button"
              className="pp-img"
              onClick={() => (s.state === 'error' ? picker.retry(s.key) : setViewing(i))}
              aria-label={s.state === 'error' ? `第 ${i + 1} 张没传上去，重传` : `看第 ${i + 1} 张`}
            >
              <img src={s.preview} alt="" />
              {s.state === 'uploading' && (
                <span className="pp-ring" style={{ '--p': `${s.percent * 3.6}deg` } as React.CSSProperties}>
                  <span>{s.percent}%</span>
                </span>
              )}
              {s.state === 'error' && (
                <span className="pp-fail">
                  <RotateCw size={20} />
                  重传
                </span>
              )}
            </button>
            <button
              type="button"
              className="pp-del"
              onClick={() => picker.remove(s.key)}
              aria-label={`删掉第 ${i + 1} 张`}
            >
              <X size={14} strokeWidth={2.6} />
            </button>
          </div>
        ))}
        {shots.length < max && (
          <button type="button" className="pp-add" onClick={() => setChoosing(true)}>
            <ImagePlus size={24} strokeWidth={1.7} />
            <span>
              {shots.length}/{max}
            </span>
          </button>
        )}
      </div>
      <p className={`pp-hint${picker.failed ? ' err' : ''}`}>
        {picker.failed ? '有照片没传上去，点那张重传，或者删掉' : hint}
      </p>

      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target)} />
      <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target)} />

      {createPortal(
        <div className={`pp-mask${choosing ? ' on' : ''}`} inert={!choosing}>
          <button type="button" className="pp-scrim" aria-label="取消" onClick={() => setChoosing(false)} />
          <div className="pp-sheet" role="dialog" aria-label="添加照片">
            <button type="button" onClick={() => open('camera')}>
              <Camera size={20} /> 拍照
            </button>
            <button type="button" onClick={() => open('album')}>
              <Images size={20} /> 从相册选
            </button>
            <button type="button" className="pp-cancel" onClick={() => setChoosing(false)}>
              取消
            </button>
          </div>
        </div>,
        document.body,
      )}

      {viewing !== null && shots[viewing] && (
        <Viewer
          shots={shots}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
          onDelete={(key) => {
            picker.remove(key);
            setViewing(shots.length > 1 ? Math.min(viewing, shots.length - 2) : null);
          }}
        />
      )}
    </div>
  );
}

function Viewer({
  shots,
  index,
  onIndex,
  onClose,
  onDelete,
}: {
  shots: Shot[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onDelete: (key: number) => void;
}) {
  const s = shots[index];
  const many = shots.length > 1;
  const start = useRef<number | null>(null);
  const go = (step: number) => onIndex((index + step + shots.length) % shots.length);
  return createPortal(
    <div
      className="pp-view"
      role="dialog"
      aria-label="看照片"
      onTouchStart={(e) => {
        start.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (start.current === null || !many) return;
        const dx = e.changedTouches[0].clientX - start.current;
        start.current = null;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="pp-view-top">
        <button type="button" onClick={onClose} aria-label="关闭">
          <X size={24} />
        </button>
        <span>
          {index + 1} / {shots.length}
        </span>
        <button type="button" onClick={() => onDelete(s.key)} aria-label="删掉这张">
          <Trash2 size={22} />
        </button>
      </div>
      <img key={s.key} src={s.preview} alt={`第 ${index + 1} 张`} />
      {many && (
        <>
          <button type="button" className="pp-view-nav prev" onClick={() => go(-1)} aria-label="上一张">
            <ChevronLeft size={26} />
          </button>
          <button type="button" className="pp-view-nav next" onClick={() => go(1)} aria-label="下一张">
            <ChevronRight size={26} />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
