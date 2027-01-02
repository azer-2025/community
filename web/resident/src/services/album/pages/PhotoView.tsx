import {
  BookHeart,
  ChevronLeft,
  Columns2,
  Download,
  Images,
  Info,
  Palette,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Spinner, useLoad, useTitle, useToast } from '../../../components';
import { deletePhoto, FIX_NAMES, type FixKind, formatSize, formatTime, getPage, getPhoto } from '../api';
import { Sheet } from '../sheet';
import { AddExistingPhoto } from './Collections';
import { Compare } from './Compare';
import { FixSheet } from './FixSheet';
import { AlbumGlassMenu, type AlbumMenuItem } from './PotluckUi';

interface StripItem {
  id: number;
  thumb: string;
  taken_at?: string | null;
  uploaded_at?: string;
}

const SUB_TICKS = 3; // 每张照片之间 3 根刻度线（1 主刻度 + 2 次刻度）
const TICK_GAP = 12; // 刻度间距 px
const STEP_PX = SUB_TICKS * TICK_GAP; // 每张照片对应的标尺位移 px

function parsePhotoDateParts(iso?: string | null): { date: string; time: string; dayKey: string } {
  if (!iso) return { date: '最近', time: '00:00', dayKey: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '最近', time: '00:00', dayKey: '' };
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return {
    date: `${m}月${day}日`,
    time: `${hh}:${mm}`,
    dayKey: `${d.getFullYear()}-${m}-${day}`,
  };
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(t: number) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * 1:1 复刻视频纯白极简照片浏览页：
 * - 居中标题 + 照片数/天数副标题，左上角极简返回，右上角轻透菜单
 * - 中央大圆角主图 + 左右窄条预览胶囊（拖动/滑尺时丝滑伸缩变形 + 速度动态模糊）
 * - 居中场景/瞬间标题
 * - 底部纯黑时间胶囊 + 居中黑色指针 + 可拖拽滚动的波峰刻度标尺
 */
export default function PhotoView() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const locState = location.state as { strip?: StripItem[]; dir?: 'next' | 'prev' } | null;

  const [loadedPhoto, reload, error] = useLoad(() => getPhoto(id), [id]);
  const [strip, setStrip] = useState<StripItem[]>(() => locState?.strip ?? []);
  const [cachedPhoto, setCachedPhoto] = useState<typeof loadedPhoto>(undefined);

  useEffect(() => {
    if (!loadedPhoto) return;
    setCachedPhoto(loadedPhoto);
    setStrip((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: loadedPhoto.id,
            thumb: loadedPhoto.thumb,
            taken_at: loadedPhoto.taken_at,
            uploaded_at: loadedPhoto.uploaded_at,
          },
        ];
      }
      let changed = false;
      const next = prev.map((it) => {
        if (String(it.id) !== String(loadedPhoto.id)) return it;
        if (it.taken_at === loadedPhoto.taken_at && it.uploaded_at === loadedPhoto.uploaded_at) return it;
        changed = true;
        return { ...it, taken_at: loadedPhoto.taken_at, uploaded_at: loadedPhoto.uploaded_at };
      });
      return changed ? next : prev;
    });
  }, [loadedPhoto]);

  // 拉取相册时间线补全相邻照片与拍摄时间（即使从缩略图带入 strip 也补齐时间字段）
  useEffect(() => {
    const needMeta = strip.length <= 1 || strip.some((s) => !s.uploaded_at && !s.taken_at);
    if (!needMeta) return;
    let cancelled = false;
    void getPage(null)
      .then((page) => {
        if (cancelled || page.items.length === 0) return;
        const byId = new Map(page.items.map((p) => [p.id, p]));
        setStrip((prev) => {
          if (prev.length <= 1) {
            return page.items.map((p) => ({
              id: p.id,
              thumb: p.thumb,
              taken_at: p.taken_at,
              uploaded_at: p.uploaded_at,
            }));
          }
          return prev.map((it) => {
            const hit = byId.get(it.id);
            return hit ? { ...it, taken_at: hit.taken_at, uploaded_at: hit.uploaded_at } : it;
          });
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [strip.length, strip.some]);

  const photo = loadedPhoto ?? cachedPhoto;
  const activeStripItem = strip.find((s) => String(s.id) === String(id));
  const curIdx = useMemo(() => {
    const idx = strip.findIndex((s) => String(s.id) === String(id));
    return Math.max(idx, 0);
  }, [strip, id]);

  const [full, setFull] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [peerUrl, setPeerUrl] = useState('');
  const [sharingSheet, setSharingSheet] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [fixing, setFixing] = useState<FixKind | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  // 连续浮点位置 pos（0 .. strip.length - 1）与实时速度模糊
  const [pos, setPos] = useState(curIdx);
  const [blurPx, setBlurPx] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [stageW, setStageW] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 390));

  const posRef = useRef(curIdx);
  const velRef = useRef(0);
  const draggingRef = useRef(false);
  const dragModeRef = useRef<'ruler' | 'carousel' | null>(null);
  const dragStartXRef = useRef(0);
  const dragStartPosRef = useRef(0);
  const lastMoveTimeRef = useRef(0);
  const lastMovePosRef = useRef(0);
  const springRafRef = useRef<number | null>(null);
  const blurDecayRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useTitle('照片');

  // 监听视口宽度，精确计算主图与两侧窄条布局
  useEffect(() => {
    const update = () => {
      const w = stageRef.current?.clientWidth || window.innerWidth || 390;
      setStageW(w);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const stopSpring = useCallback(() => {
    if (springRafRef.current !== null) {
      window.cancelAnimationFrame(springRafRef.current);
      springRafRef.current = null;
    }
  }, []);

  // 弹簧动画滑向目标索引
  const animateTo = useCallback(
    (targetIdx: number) => {
      stopSpring();
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduced) {
        posRef.current = targetIdx;
        setPos(targetIdx);
        setBlurPx(0);
        return;
      }

      let lastT = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(0.032, (now - lastT) / 1000);
        lastT = now;
        const stiffness = 210;
        const damping = 26;
        const diff = targetIdx - posRef.current;
        const acc = diff * stiffness - velRef.current * damping;
        velRef.current += acc * dt;
        posRef.current += velRef.current * dt;

        const speed = Math.abs(velRef.current);
        setPos(posRef.current);
        setBlurPx(speed > 0.35 ? Math.min(6.5, (speed - 0.35) * 0.9) : 0);

        if (Math.abs(diff) < 0.002 && speed < 0.01) {
          posRef.current = targetIdx;
          velRef.current = 0;
          setPos(targetIdx);
          setBlurPx(0);
          springRafRef.current = null;
          return;
        }
        springRafRef.current = window.requestAnimationFrame(tick);
      };
      springRafRef.current = window.requestAnimationFrame(tick);
    },
    [stopSpring],
  );

  // 路由切换 curIdx 或初次补齐 strip 时同步位置（初次补齐直接对齐不飞跃）
  const prevStripLenRef = useRef(strip.length);
  useEffect(() => {
    if (draggingRef.current) return;
    if (prevStripLenRef.current <= 1 && strip.length > 1) {
      prevStripLenRef.current = strip.length;
      stopSpring();
      posRef.current = curIdx;
      velRef.current = 0;
      setPos(curIdx);
      setBlurPx(0);
      return;
    }
    prevStripLenRef.current = strip.length;
    if (Math.abs(posRef.current - curIdx) > 0.001) {
      animateTo(curIdx);
    }
  }, [curIdx, strip.length, animateTo, stopSpring]);

  useEffect(() => () => stopSpring(), [stopSpring]);

  const peer = photo?.source
    ? { id: photo.source.id, thumb: photo.source.thumb, mode: 'is-derived' as const }
    : photo?.derived[0]
      ? { id: photo.derived[0].id, thumb: photo.derived[0].thumb, mode: 'is-source' as const }
      : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset transient view state when switching photo id
  useEffect(() => {
    setFull(false);
    setImgFailed(false);
    setComparing(false);
    setPeerUrl('');
  }, [id]);

  useEffect(() => {
    if (!comparing || !peer) return;
    let cancelled = false;
    setPeerUrl(peer.thumb);
    void getPhoto(String(peer.id))
      .then((detail) => {
        if (!cancelled) setPeerUrl(detail.url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [comparing, peer]);

  const back = useCallback(() => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/s/album/?tab=timeline', { replace: true });
  }, [navigate]);

  const jumpTo = useCallback(
    (targetIdx: number) => {
      const clamped = clamp(targetIdx, 0, Math.max(0, strip.length - 1));
      const target = strip[clamped];
      if (!target) return;
      animateTo(clamped);
      if (String(target.id) === String(id)) return;
      const nextDir = clamped > curIdx ? 'next' : 'prev';
      navigate(`/s/album/photo/${target.id}`, { replace: true, state: { strip, dir: nextDir } });
    },
    [strip, id, curIdx, navigate, animateTo],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') back();
      else if (e.key === 'ArrowRight' && curIdx < strip.length - 1) jumpTo(curIdx + 1);
      else if (e.key === 'ArrowLeft' && curIdx > 0) jumpTo(curIdx - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, curIdx, strip.length, jumpTo]);

  // 手势拖拽：支持底部标尺拖拽（向相反方向拉动）与主图区左右滑动
  const startDrag = (mode: 'ruler' | 'carousel', e: RPointerEvent<HTMLElement>) => {
    if (comparing || strip.length <= 1) return;
    stopSpring();
    draggingRef.current = true;
    dragModeRef.current = mode;
    dragStartXRef.current = e.clientX;
    dragStartPosRef.current = posRef.current;
    lastMoveTimeRef.current = performance.now();
    lastMovePosRef.current = posRef.current;
    velRef.current = 0;
    setScrubbing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveDrag = (e: RPointerEvent<HTMLElement>) => {
    if (!draggingRef.current || !dragModeRef.current) return;
    const dx = e.clientX - dragStartXRef.current;
    const maxIdx = Math.max(0, strip.length - 1);
    const scale = dragModeRef.current === 'ruler' ? STEP_PX : Math.max(180, stageW * 0.62);
    const raw = dragStartPosRef.current - dx / scale;
    // 边缘微阻尼橡皮筋
    let next = raw;
    if (raw < 0) next = raw * 0.28;
    else if (raw > maxIdx) next = maxIdx + (raw - maxIdx) * 0.28;

    const now = performance.now();
    const dt = Math.max(0.008, (now - lastMoveTimeRef.current) / 1000);
    const instVel = (next - lastMovePosRef.current) / dt;
    velRef.current = velRef.current * 0.55 + instVel * 0.45;
    lastMoveTimeRef.current = now;
    lastMovePosRef.current = next;

    posRef.current = next;
    setPos(next);

    const speed = Math.abs(velRef.current);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setBlurPx(!reduced && speed > 0.6 ? Math.min(7, (speed - 0.6) * 0.85) : 0);

    if (blurDecayRef.current !== null) window.clearTimeout(blurDecayRef.current);
    blurDecayRef.current = window.setTimeout(() => {
      if (draggingRef.current) setBlurPx(0);
    }, 90);
  };

  const endDrag = () => {
    if (!draggingRef.current) return;
    const mode = dragModeRef.current;
    draggingRef.current = false;
    dragModeRef.current = null;
    setScrubbing(false);
    if (blurDecayRef.current !== null) {
      window.clearTimeout(blurDecayRef.current);
      blurDecayRef.current = null;
    }

    const maxIdx = Math.max(0, strip.length - 1);
    const momentum = mode === 'ruler' ? velRef.current * 0.14 : velRef.current * 0.18;
    let target = Math.round(clamp(posRef.current + momentum, 0, maxIdx));
    // 主图区轻滑一小段也允许翻页
    if (mode === 'carousel' && target === curIdx && Math.abs(velRef.current) > 0.9) {
      target = clamp(curIdx + (velRef.current > 0 ? 1 : -1), 0, maxIdx);
    }
    jumpTo(target);
  };

  const handleSave = async () => {
    if (!photo) return;
    try {
      const a = document.createElement('a');
      a.href = photo.url;
      a.download = `photo-${photo.id}.jpg`;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('已开始保存照片');
    } catch {
      toast('保存失败，请稍后重试', 'err');
    }
  };

  const remove = async () => {
    if (!photo) return;
    setBusy(true);
    try {
      await deletePhoto(photo.id);
      toast('已放进回收站，30 天内能恢复');
      back();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
      setAsking(false);
    }
  };

  const isCurrentLoaded = !!loadedPhoto && String(loadedPhoto.id) === String(id);
  const photoSrc =
    isCurrentLoaded && retryKey > 0 && !loadedPhoto.url.startsWith('blob:')
      ? `${loadedPhoto.url}${loadedPhoto.url.includes('?') ? '&' : '?'}retry=${retryKey}`
      : isCurrentLoaded
        ? loadedPhoto.url
        : '';

  // 当前标尺对准的近似照片（用于实时更新黑胶囊日期与副标题）
  const nearestIdx = clamp(Math.round(pos), 0, Math.max(0, strip.length - 1));
  const nearestItem = strip[nearestIdx] ?? activeStripItem;
  const activeIso =
    nearestIdx === curIdx && photo
      ? (photo.taken_at ?? photo.uploaded_at)
      : (nearestItem?.taken_at ?? nearestItem?.uploaded_at ?? photo?.taken_at ?? photo?.uploaded_at);
  const dateParts = useMemo(() => parsePhotoDateParts(activeIso), [activeIso]);

  const dayCount = useMemo(() => {
    const keys = new Set<string>();
    for (const s of strip) {
      const dk = parsePhotoDateParts(s.taken_at ?? s.uploaded_at).dayKey;
      if (dk) keys.add(dk);
    }
    return Math.max(1, keys.size);
  }, [strip]);

  // 居中瞬间标题（优先场景标签 / 人物 / 上传者瞬间）
  const momentCaption = useMemo(() => {
    if (nearestIdx !== curIdx) return `第 ${nearestIdx + 1} / ${strip.length} 张`;
    if (photo?.tags && photo.tags.length > 0) return photo.tags[0];
    if (photo?.people && photo.people.length > 0) {
      const named = photo.people.map((p) => p.name).filter(Boolean);
      if (named.length > 0) return named.slice(0, 2).join(' · ');
    }
    return photo?.uploader ? `${photo.uploader}的家庭瞬间` : '家庭相册';
  }, [nearestIdx, curIdx, strip.length, photo]);

  const menuItems: AlbumMenuItem[] = photo
    ? [
        { key: 'save', label: '保存原图到相册', icon: <Download size={16} />, onClick: () => void handleSave() },
        ...(peer
          ? [
              {
                key: 'compare',
                label: comparing ? '退出前后对比' : '原图/修复对比',
                icon: <Columns2 size={16} />,
                onClick: () => setComparing((v) => !v),
              },
            ]
          : []),
        { key: 'restore', label: '老照片修复', icon: <Sparkles size={16} />, onClick: () => setFixing('restore') },
        { key: 'colorize', label: '黑白上色', icon: <Palette size={16} />, onClick: () => setFixing('colorize') },
        ...(photo.can_contribute
          ? [{ key: 'share', label: '加入共享相册', icon: <Images size={16} />, onClick: () => setSharingSheet(true) }]
          : []),
        {
          key: 'memoir',
          label: '写进家族回忆录',
          icon: <BookHeart size={16} />,
          onClick: () => navigate('/s/memoir/'),
        },
        {
          key: 'info',
          label: '照片详情与标签',
          icon: <Info size={16} />,
          dividerBefore: true,
          onClick: () => setInfoOpen(true),
        },
        ...(photo.can_delete
          ? [
              {
                key: 'delete',
                label: '删除照片',
                icon: <Trash2 size={16} />,
                danger: true,
                dividerBefore: true,
                onClick: () => setAsking(true),
              },
            ]
          : []),
      ]
    : [];

  // 计算画廊每张卡片的连续无跳变几何布局（1:1 复刻视频主图 + 左右窄条胶囊）
  const heroW = Math.min(312, Math.round(stageW * 0.74));
  const peekW = 28;
  const cardGap = 12;
  const totalStrip = Math.max(1, strip.length);
  const maxPos = Math.max(0, totalStrip - 1);
  // 边缘橡皮筋只做轻位移，绝不把首尾主图挤成窄条
  const layoutPos = clamp(pos, 0, maxPos);
  const overscrollPx = (pos - layoutPos) * 56;

  const widthOf = (idx: number) => {
    const t = smoothstep(1 - Math.abs(idx - layoutPos));
    return peekW + (heroW - peekW) * t;
  };

  // 连续累算每张卡片在虚拟胶片轨道上的精确左边缘与中心，零 0.5 跳变
  const widths: number[] = [];
  const lefts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < totalStrip; i += 1) {
    const w = widthOf(i);
    widths.push(w);
    lefts.push(cursor);
    cursor += w + cardGap;
  }

  const i0 = clamp(Math.floor(layoutPos), 0, maxPos);
  const i1 = clamp(i0 + 1, 0, maxPos);
  const frac = layoutPos - i0;
  const c0 = (lefts[i0] ?? 0) + (widths[i0] ?? heroW) / 2;
  const c1 = (lefts[i1] ?? 0) + (widths[i1] ?? heroW) / 2;
  const cameraX = c0 * (1 - frac) + c1 * frac + overscrollPx;

  const centerFloor = Math.round(layoutPos);
  const visibleRange: number[] = [];
  for (let i = Math.max(0, centerFloor - 2); i <= Math.min(totalStrip - 1, centerFloor + 2); i += 1) {
    visibleRange.push(i);
  }

  // 底部刻度标尺：总刻度数 = (strip.length - 1) * SUB_TICKS + 1，左右各补几根淡出刻度营造连续感
  const coreTicks = Math.max(1, (totalStrip - 1) * SUB_TICKS + 1);
  const padTicks = 8;
  const tickIndices = useMemo(() => {
    const arr: number[] = [];
    for (let t = -padTicks; t < coreTicks + padTicks; t += 1) arr.push(t);
    return arr;
  }, [coreTicks]);

  return (
    <div className="r-page pa-viewer" data-no-drawer>
      {/* 顶部极简白底导航栏（左返回 / 中标题+副标题 / 右更多菜单） */}
      <header className="pv2-nav">
        <button type="button" className="pv2-back-btn" onClick={back} aria-label="返回">
          <ChevronLeft size={24} strokeWidth={2.2} />
        </button>
        <div className="pv2-head-meta">
          <h1 className="pv2-head-title">{photo?.uploader || '家人相册'}</h1>
          <p className="pv2-head-sub">
            {totalStrip} 张照片 · {dayCount} 天
          </p>
        </div>
        <AlbumGlassMenu items={menuItems} ariaLabel="照片更多操作" />
      </header>

      {error && <ErrorState message={error} onRetry={reload} />}
      {!error && !photo && !activeStripItem && (
        <div className="pv2-loading">
          <Spinner />
        </div>
      )}

      {(photo || activeStripItem) && (
        <main className="pv2-main">
          {/* 中央可变宽度画廊（主图 + 左右窄条胶囊 + 速度模糊） */}
          <div
            ref={stageRef}
            className="pv2-stage"
            data-no-drawer
            onPointerDown={(e) => startDrag('carousel', e)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {visibleRange.map((idx) => {
              const item = strip[idx] ?? activeStripItem;
              if (!item) return null;
              const dist = Math.abs(idx - layoutPos);
              const focus = smoothstep(1 - dist); // 1 = 正中主图, 0 = 两侧窄条
              const w = widths[idx] ?? peekW;
              const scaleY = 0.8 + 0.2 * focus;
              const radius = 14 + 12 * focus;
              const opacity = dist <= 1.25 ? 0.9 + 0.1 * focus : Math.max(0, 1 - (dist - 1.25) * 2.2);
              const screenLeft = stageW / 2 + ((lefts[idx] ?? 0) - cameraX);
              const isHero = idx === curIdx && !scrubbing && dist < 0.08;

              const cardStyle: CSSProperties = {
                width: `${w.toFixed(1)}px`,
                borderRadius: `${radius.toFixed(1)}px`,
                opacity,
                transform: `translate3d(${screenLeft.toFixed(1)}px, -50%, 0) scaleY(${scaleY.toFixed(4)})`,
                filter: blurPx > 0.2 ? `blur(${blurPx.toFixed(2)}px)` : undefined,
                zIndex: Math.round(10 - dist * 3),
              };

              return (
                <div key={item.id} className={`pv2-card${focus > 0.85 ? ' is-center' : ''}`} style={cardStyle}>
                  {idx !== curIdx && (
                    <button
                      type="button"
                      className="pv2-peek-hit"
                      aria-label={`查看第 ${idx + 1} 张照片`}
                      onClick={() => {
                        if (!draggingRef.current) jumpTo(idx);
                      }}
                    />
                  )}
                  {isHero && isCurrentLoaded && loadedPhoto.fix_kind && (
                    <span className="pv2-aigc">AI 生成 · 原图已保留</span>
                  )}
                  {isHero && comparing && peer && isCurrentLoaded ? (
                    <Compare
                      before={peer.mode === 'is-derived' ? peerUrl || peer.thumb : loadedPhoto.url}
                      after={peer.mode === 'is-derived' ? loadedPhoto.url : peerUrl || peer.thumb}
                    />
                  ) : isHero && imgFailed ? (
                    <div className="pv2-retry" role="alert">
                      <p>原图加载失败</p>
                      <Button
                        kind="ghost"
                        onClick={() => {
                          setImgFailed(false);
                          setFull(false);
                          setRetryKey((k) => k + 1);
                        }}
                      >
                        <RotateCcw size={16} /> 重试
                      </Button>
                    </div>
                  ) : (
                    <>
                      <img className="pv2-img is-thumb" src={item.thumb} alt="" draggable={false} />
                      {idx === curIdx && photoSrc && (
                        <img
                          key={`${id}-${retryKey}`}
                          className={`pv2-img is-full${full ? ' is-ready' : ''}`}
                          src={photoSrc}
                          alt="照片"
                          draggable={false}
                          onLoad={() => setFull(true)}
                          onError={() => setImgFailed(true)}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* 居中瞬间标题 */}
          <div className={`pv2-caption${blurPx > 1.2 ? ' is-blur' : ''}`}>{momentCaption}</div>

          {/* 底部时间黑胶囊 + 居中黑色指针 + 可拖拽滚动刻度尺 */}
          <section
            className="pv2-scrubber"
            data-no-drawer
            aria-label="照片时间标尺"
            onPointerDown={(e) => startDrag('ruler', e)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <div className="pv2-pill" aria-live="polite">
              <span className="pv2-pill-date">{dateParts.date}</span>
              <span className={`pv2-pill-time${blurPx > 1.2 ? ' is-blur' : ''}`}>{dateParts.time}</span>
            </div>
            <div className="pv2-ruler-wrap">
              <span className="pv2-needle" aria-hidden="true" />
              <div
                className="pv2-ticks"
                style={{
                  transform: `translate3d(${-pos * STEP_PX}px, 0, 0)`,
                }}
              >
                {tickIndices.map((t) => {
                  const inBounds = t >= 0 && t < coreTicks;
                  const distFromNeedle = Math.abs(t - pos * SUB_TICKS);
                  const wave = Math.exp(-(distFromNeedle * distFromNeedle) / 28);
                  const isMajor = inBounds && t % SUB_TICKS === 0;
                  const h = Math.round(13 + wave * 11 + (isMajor ? 2 : 0));
                  return (
                    <span
                      key={t}
                      className={`pv2-tick${isMajor ? ' is-major' : ''}${inBounds ? '' : ' is-ghost'}`}
                      style={{
                        left: `${t * TICK_GAP}px`,
                        height: `${h}px`,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          </section>
        </main>
      )}

      {photo && infoOpen && (
        <Sheet title="照片详情" onClose={() => setInfoOpen(false)}>
          <dl className="pa-info-dl">
            <div>
              <dt>拍摄时间</dt>
              <dd>{photo.taken_at ? formatTime(photo.taken_at) : '无拍摄时间'}</dd>
            </div>
            <div>
              <dt>上传时间</dt>
              <dd>{formatTime(photo.uploaded_at)}</dd>
            </div>
            <div>
              <dt>来源</dt>
              <dd>
                {photo.uploader} {photo.fix_kind ? FIX_NAMES[photo.fix_kind] : '上传'}
              </dd>
            </div>
            <div>
              <dt>文件大小</dt>
              <dd>{formatSize(photo.size)}</dd>
            </div>
          </dl>
          {(photo.people.length > 0 || photo.tags.length > 0 || photo.source || photo.derived.length > 0) && (
            <div className="album-view-chips">
              {photo.source && (
                <Link
                  to={`/s/album/photo/${photo.source.id}`}
                  replace
                  className="fixed"
                  onClick={() => setInfoOpen(false)}
                >
                  看原照片
                </Link>
              )}
              {photo.derived.map((d) => (
                <Link key={d.id} to={`/s/album/photo/${d.id}`} className="fixed" onClick={() => setInfoOpen(false)}>
                  {FIX_NAMES[d.kind] ?? '修复'}后的
                </Link>
              ))}
              {photo.people.map((p) => (
                <Link key={p.id} to={`/s/album/person/${p.id}`} className="person" onClick={() => setInfoOpen(false)}>
                  {p.name || '未命名'}
                </Link>
              ))}
              {photo.tags.map((t) => (
                <Link key={t} to={`/s/album/scene/${encodeURIComponent(t)}`} onClick={() => setInfoOpen(false)}>
                  # {t}
                </Link>
              ))}
            </div>
          )}
        </Sheet>
      )}

      {photo && sharingSheet && (
        <Sheet title="加入家庭共享相册" onClose={() => setSharingSheet(false)}>
          <AddExistingPhoto key={photo.id} photo={photo.id} onAdded={() => setSharingSheet(false)} />
        </Sheet>
      )}
      {photo && fixing && <FixSheet photo={photo} kind={fixing} onClose={() => setFixing(null)} />}
      {asking && (
        <Sheet title="删除这张照片？" onClose={() => setAsking(false)} busy={busy}>
          <p className="album-sheet-p">先放进回收站，30 天内可以恢复，之后自动彻底删除。</p>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setAsking(false)} disabled={busy}>
              不删了
            </Button>
            <Button kind="danger" loading={busy} onClick={remove}>
              删除
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
