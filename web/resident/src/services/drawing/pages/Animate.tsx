import { Check } from 'lucide-react';
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { createWork, getMeta } from '../api';
import { PhotoPick, SubmitBar, usePhoto } from '../parts';

/** 每种动法一个 emoji（动法本身写在 agents/drawing/animate-motions.toml） */
const EMOJI: Record<string, string> = { alive: '✨', breeze: '🍃', magic: '🪄' };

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
  const motionRef = useRef<HTMLDivElement>(null);
  const motionMap = useRef(new Map<string, HTMLButtonElement>());
  const [motionThumb, setMotionThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const motionReady = useRef(false);
  const [motionAnim, setMotionAnim] = useState(false);

  const motion = meta ? (meta.motions.find((m) => m.key === chosen) ?? meta.motions[0]) : null;
  const motionKey = motion?.key ?? '';

  useLayoutEffect(() => {
    const measure = () => {
      const btn = motionKey ? motionMap.current.get(motionKey) : undefined;
      if (!btn) {
        setMotionThumb(null);
        return;
      }
      setMotionThumb({ x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight });
      if (!motionReady.current) {
        motionReady.current = true;
        requestAnimationFrame(() => setMotionAnim(true));
      }
    };
    measure();
    const el = motionRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [motionKey]);

  if (error)
    return (
      <Shell>
        <ErrorState message={error} onRetry={reload} />
      </Shell>
    );

  if (meta && !meta.kinds.animate.ready) {
    return (
      <Shell>
        <p className="dr-tip" role="status">
          暂未配置此生成能力，不会上传照片。历史作品仍可查看。
        </p>
      </Shell>
    );
  }

  const submit = async () => {
    if (!photo || !motion) return;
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
        meta ? (
          <SubmitBar
            meta={meta}
            cost={meta.kinds.animate.cost}
            ready={!!photo}
            busy={busy}
            label="变成动画"
            onSubmit={submit}
          />
        ) : (
          <AnimateBarSkeleton />
        )
      }
    >
      <h2 className="dr-step">1 · 拍一张孩子的画</h2>
      <PhotoPick photo={photo} onChange={setPhoto} />
      <p className="dr-tip">画平放、光线亮、整张画都拍进来，别带桌面和手指，动起来最好看。</p>
      <h2 className="dr-step">2 · 选一种动法</h2>
      {!meta || !motion ? (
        <MotionsSkeleton />
      ) : (
        <div ref={motionRef} className="dr-motions">
          {motionThumb && (
            <span
              className={`ap-chip-thumb dr-motion-thumb${motionAnim ? ' is-anim' : ''}`}
              aria-hidden="true"
              style={{
                width: motionThumb.w,
                height: motionThumb.h,
                transform: `translate3d(${motionThumb.x}px, ${motionThumb.y}px, 0)`,
              }}
            />
          )}
          {meta.motions.map((m, i) => {
            const on = m.key === motion.key;
            return (
              <button
                key={m.key}
                ref={(node) => {
                  if (node) motionMap.current.set(m.key, node);
                  else motionMap.current.delete(m.key);
                }}
                type="button"
                aria-pressed={on}
                className={`dr-motion${on ? ' on' : ''}`}
                style={{ '--i': i } as CSSProperties}
                onClick={() => setChosen(m.key)}
              >
                <Emoji e={EMOJI[m.key] ?? '✨'} size={24} tile={44} color="#6e45d8" />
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
      )}
      <p className="dr-tip">
        做出来是 5 秒的无声小视频，大约 1～2 分钟。画里的线条、颜色会保留，孩子认得出是自己的画。
      </p>
    </Shell>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page bl-page">
      <BillsHeader title="画作变动画" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}

/** 动法还没回来：照片、说明照常（可以先拍画），三行动法（紫色图标块、名字、一句说明、右边的圆圈） */
function MotionsSkeleton() {
  return (
    <Skeleton className="dr-motions">
      {[
        [52, 140],
        [36, 120],
        [36, 110],
      ].map(([a, b]) => (
        <div key={b} className="dr-motion">
          <Sk w={44} h={44} r={14} className="dr-sk-purple" />
          <span className="dr-motion-txt dr-sk-sum">
            <Sk w={a} h={17} />
            <Sk w={b} h={13} />
          </span>
          <Sk w={22} h={22} r="50%" className="dr-sk-ring" />
        </div>
      ))}
    </Skeleton>
  );
}

/** 底部栏：用几次、还剩几次换成两条灰，按钮照常（还不能点） */
function AnimateBarSkeleton() {
  return (
    <div className="dr-bar">
      <Skeleton className="dr-bar-sum dr-sk-sum">
        <Sk w={52} h={15} />
        <Sk w={96} h={13} />
      </Skeleton>
      <Button disabled>变成动画</Button>
    </div>
  );
}
