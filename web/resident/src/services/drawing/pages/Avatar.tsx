import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { createWork, getMeta } from '../api';
import { PhotoPick, previewOf, SubmitBar, usePhoto } from '../parts';

/** 卡通头像（B2-43）：选照片、选风格 → 提交后去作品页看进度。`?style=` 带上次的风格（再画一次）。 */
export default function Avatar() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [meta, reload, error] = useLoad(getMeta);
  const [photo, setPhoto] = usePhoto();
  const [chosen, setStyle] = useState(params.get('style') ?? '');
  const [busy, setBusy] = useState(false);

  if (error)
    return (
      <Shell>
        <ErrorState message={error} onRetry={reload} />
      </Shell>
    );
  if (!meta)
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  const style = meta.styles.some((s) => s.key === chosen) ? chosen : meta.styles[0].key;
  const cost = meta.kinds.avatar.cost;

  const submit = async () => {
    if (!photo) return;
    setBusy(true);
    try {
      const work = await createWork('avatar', style, photo.blob);
      navigate(`/s/drawing/works/${work.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      reload(); // 次数可能变了
      setBusy(false);
    }
  };

  return (
    <Shell bar={<SubmitBar meta={meta} cost={cost} ready={!!photo} busy={busy} label="开始生成" onSubmit={submit} />}>
      <h2 className="dr-step">1 · 选一张照片</h2>
      <PhotoPick photo={photo} onChange={setPhoto} />
      <p className="dr-tip">正脸、光线好的照片效果最好，一张照片里最好只有一个人。</p>
      <h2 className="dr-step">2 · 选风格</h2>
      <div className="dr-styles">
        {meta.styles.map((s) => (
          <button
            key={s.key}
            aria-pressed={s.key === style}
            className={`dr-style${s.key === style ? ' on' : ''}`}
            onClick={() => setStyle(s.key)}
          >
            <span className="dr-style-img">
              <img src={previewOf(s.key)} alt="" />
              {s.key === style && (
                <i>
                  <Check size={14} strokeWidth={3} />
                </i>
              )}
            </span>
            {s.name}
          </button>
        ))}
      </div>
      <p className="dr-tip">示例图是用样例照片画的。一次出 1 张，不满意可以换个风格再画，另算 1 次。</p>
    </Shell>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page">
      <NavBar title="卡通头像" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}
