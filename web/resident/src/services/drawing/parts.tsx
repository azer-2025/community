import { Camera, ImagePlus, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useMatch } from 'react-router-dom';
import { Button, useToast } from '../../components';
import type { DrawingMeta, Quota, Work } from './api';
import { type Photo, preparePhoto } from './photo';

/** 风格、模板的效果小图：B1-53 的样图（Unsplash 人像画出来的），不是居民的照片。 */
const PREVIEW = import.meta.glob<string>('./img/*.webp', { eager: true, import: 'default' });
export const previewOf = (key: string) => PREVIEW[`./img/${key}.webp`];

/** 「AI 生成」角标（docs/rules/ai_label.md）：只给示例图这类没画标识的图用；作品本身的标识由 A2-63 画在图上（B3-34）。 */
export function AiMark() {
  return <span className="dr-ai">AI 生成</span>;
}

export function resetText(q: Quota) {
  const [, m, d] = q.resets_on.split('-').map(Number);
  return `${m} 月 ${d} 日恢复`;
}

/** 本月免费次数。 */
export function QuotaCard({ quota }: { quota: Quota }) {
  return (
    <div className="r-card dr-quota">
      <span>本月免费次数</span>
      <span>
        还剩 <b className={quota.left ? '' : 'dr-red'}>{quota.left}</b> / {quota.limit} 次
        <small> · {resetText(quota)}</small>
      </span>
    </div>
  );
}

/** 选照片：点一下从相册选或拍照；选好后显示预览，再点可以换。 */
export function PhotoPick({ photo, onChange }: { photo: Photo | null; onChange: (p: Photo | null) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File) => {
    setBusy(true);
    try {
      onChange(await preparePhoto(file));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        className={`dr-pick${photo ? ' on' : ''}`}
        onClick={() => input.current?.click()}
        disabled={busy}
        aria-label={photo ? '换一张照片' : '选一张照片'}
      >
        {photo ? (
          <>
            <img src={photo.url} alt="选好的照片" />
            <span className="dr-pick-again">
              <Camera size={16} />
              换一张
            </span>
          </>
        ) : (
          <>
            {busy ? <span className="r-spinner" /> : <ImagePlus size={34} strokeWidth={1.6} />}
            <strong>{busy ? '正在处理照片' : '选一张照片'}</strong>
            <small>从相册选，或者拍一张</small>
          </>
        )}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pick(f);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** 选好的照片换掉或离开页面时，释放本地预览地址。 */
export function usePhoto() {
  const [photo, setPhoto] = useState<Photo | null>(null);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );
  return [photo, setPhoto] as const;
}

/** 页面底部：用几次、还剩几次，和生成按钮。次数不够时按钮不能点，说明哪天恢复。 */
export function SubmitBar({
  meta,
  cost,
  ready,
  busy,
  label,
  onSubmit,
}: {
  meta: DrawingMeta;
  cost: number;
  ready: boolean;
  busy: boolean;
  label: string;
  onSubmit: () => void;
}) {
  const kind = useMatch('/s/drawing/:kind')?.params.kind;
  const open = kind === 'avatar' || kind === 'card' || kind === 'animate' ? meta.kinds[kind].open : false;
  if (!open) {
    return (
      <div className="dr-bar">
        <div className="dr-bar-sum" role="status">
          暂时无法生成<small>照片不会上传，请稍后再试。</small>
        </div>
        <Button disabled>{label}</Button>
      </div>
    );
  }
  const enough = meta.quota.left >= cost;
  return (
    <div className="dr-bar">
      <div className="dr-bar-sum">
        {enough ? (
          <>
            用 {cost} 次<small>本月还剩 {meta.quota.left} 次</small>
          </>
        ) : (
          <>
            本月次数不足<small>{resetText(meta.quota)}</small>
          </>
        )}
      </div>
      <Button onClick={onSubmit} disabled={!ready || !enough} loading={busy}>
        {busy ? '正在提交' : label}
      </Button>
    </div>
  );
}

/** 作品缩略图：画好的显示作品，没画好的显示原照片和状态。 */
export function WorkThumb({ work }: { work: Work }) {
  const src = work.thumbs[0] ?? work.images[0] ?? work.photo ?? undefined;
  return (
    <Link to={`/s/drawing/works/${work.id}`} className={`dr-thumb ${work.status}`}>
      {src && <img src={src} alt={`${work.kind_name} · ${work.style_name}`} loading="lazy" />}
      {work.status === 'done' ? (
        work.media === 'video' && (
          <span className="dr-thumb-play" aria-hidden>
            <Play size={14} fill="currentColor" />
          </span>
        )
      ) : (
        <span className="dr-thumb-state">
          {work.status === 'failed'
            ? '没画出来'
            : work.status === 'blocked'
              ? '没通过审核'
              : work.status === 'running'
                ? '正在画'
                : '排队中'}
        </span>
      )}
    </Link>
  );
}
