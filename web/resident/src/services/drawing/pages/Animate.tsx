import { Check, Sparkles, Wand2, Wind } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { createWork, getMeta } from '../api';
import { PhotoPick, SubmitBar, usePhoto } from '../parts';

/** 每种动法一个图标（动法本身写在 agents/drawing/animate-motions.toml） */
const ICONS: Record<string, typeof Sparkles> = { alive: Sparkles, breeze: Wind, magic: Wand2 };

/**
 * 画作变动画（B3-32）：拍一张孩子的画，选一种动法 → 万相图生视频出 5 秒小动画，算 2 次。
 * `?style=` 带上次的动法（再做一次）。
 */
export default function Animate() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [meta, reload, error] = useLoad(getMeta);
  const [photo, setPhoto] = usePhoto();
  const [chosen, setChosen] = useState(params.get('style') ?? '');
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
  const motion = meta.motions.find((m) => m.key === chosen) ?? meta.motions[0];

  const submit = async () => {
    if (!photo) return;
    setBusy(true);
    try {
      const work = await createWork('animate', motion.key, photo.blob);
      navigate(`/s/drawing/works/${work.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      reload();
      setBusy(false);
    }
  };

  return (
    <Shell
      bar={
        <SubmitBar
          meta={meta}
          cost={meta.kinds.animate.cost}
          ready={!!photo}
          busy={busy}
          label="变成动画"
          onSubmit={submit}
        />
      }
    >
      <h2 className="dr-step">1 · 拍一张孩子的画</h2>
      <PhotoPick photo={photo} onChange={setPhoto} />
      <p className="dr-tip">画平放、光线亮、整张画都拍进来，别带桌面和手指，动起来最好看。</p>
      <h2 className="dr-step">2 · 选一种动法</h2>
      <div className="dr-motions">
        {meta.motions.map((m, i) => {
          const Icon = ICONS[m.key] ?? Sparkles;
          const on = m.key === motion.key;
          return (
            <button
              key={m.key}
              aria-pressed={on}
              className={`dr-motion${on ? ' on' : ''}`}
              style={{ '--i': i } as CSSProperties}
              onClick={() => setChosen(m.key)}
            >
              <span className="dr-motion-ic">
                <Icon size={22} strokeWidth={1.8} />
              </span>
              <span className="dr-motion-txt">
                <b>{m.name}</b>
                <small>{m.hint}</small>
              </span>
              <i className="dr-motion-check" aria-hidden>
                {on && <Check size={14} strokeWidth={3} />}
              </i>
            </button>
          );
        })}
      </div>
      <p className="dr-tip">
        做出来是 5 秒的无声小视频，大约 1～2 分钟。画里的线条、颜色会保留，孩子认得出是自己的画。
      </p>
    </Shell>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page">
      <NavBar title="画作变动画" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}
