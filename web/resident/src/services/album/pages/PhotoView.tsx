import {
  BookHeart,
  Check,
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
import { type TouchEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Spinner, useLoad, useTitle, useToast } from '../../../components';
import { deletePhoto, FIX_NAMES, type FixKind, formatSize, formatTime, getPage, getPhoto } from '../api';
import { Sheet } from '../sheet';
import { AddExistingPhoto } from './Collections';
import { Compare } from './Compare';
import { FixSheet } from './FixSheet';
import { AlbumGlassMenu, type AlbumMenuItem, avatarTone } from './PotluckUi';

interface StripItem {
  id: number;
  thumb: string;
}

/** 1:1 复刻视频暗黑 OLED 全屏大图 + 底部胶片缩略图条 + Save 变形按钮 + 左右滑动切换 */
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
    if (loadedPhoto) setCachedPhoto(loadedPhoto);
  }, [loadedPhoto]);
  const photo = loadedPhoto ?? cachedPhoto;
  const activeStripItem = strip.find((s) => String(s.id) === String(id));
  const [dir, setDir] = useState<'next' | 'prev' | ''>(() => locState?.dir ?? '');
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
  const [saved, setSaved] = useState(false);
  const touchX = useRef<number | null>(null);
  const stripRef = useRef<HTMLElement | null>(null);
  const activeThumb = useRef<HTMLButtonElement | null>(null);
  const stripReady = useRef(false);
  useTitle('照片');

  // 若直接通过链接进入，拉取一页照片作为底部胶片条
  useEffect(() => {
    if (strip.length > 0) return;
    let cancelled = false;
    void getPage(null)
      .then((page) => {
        if (!cancelled && page.items.length > 0) {
          setStrip(page.items.map((p) => ({ id: p.id, thumb: p.thumb })));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [strip.length]);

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
    setSaved(false);
  }, [id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: center active thumb without layout reflow jitter
  useEffect(() => {
    const scroller = stripRef.current;
    const btn = activeThumb.current;
    if (!scroller || !btn) return;
    const target = btn.offsetLeft + btn.offsetWidth / 2 - scroller.clientWidth / 2;
    scroller.scrollTo({ left: Math.max(0, target), behavior: stripReady.current ? 'smooth' : 'auto' });
    stripReady.current = true;
  }, [id, strip.length]);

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

  const curIdx = strip.findIndex((s) => String(s.id) === String(id));
  const jumpTo = useCallback(
    (targetIdx: number) => {
      const target = strip[targetIdx];
      if (!target || String(target.id) === String(id)) return;
      const nextDir = targetIdx > curIdx ? 'next' : 'prev';
      setDir(nextDir);
      navigate(`/s/album/photo/${target.id}`, { replace: true, state: { strip, dir: nextDir } });
    },
    [strip, id, curIdx, navigate],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') back();
      else if (e.key === 'ArrowRight' && curIdx >= 0 && curIdx < strip.length - 1) jumpTo(curIdx + 1);
      else if (e.key === 'ArrowLeft' && curIdx > 0) jumpTo(curIdx - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, curIdx, strip.length, jumpTo]);

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (comparing) return;
    touchX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (comparing || touchX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchX.current;
    const dx = endX - touchX.current;
    touchX.current = null;
    if (dx < -48 && curIdx >= 0 && curIdx < strip.length - 1) jumpTo(curIdx + 1);
    else if (dx > 48 && curIdx > 0) jumpTo(curIdx - 1);
  };

  const handleSave = async () => {
    if (!photo) return;
    setSaved(true);
    try {
      const a = document.createElement('a');
      a.href = photo.url;
      a.download = `photo-${photo.id}.jpg`;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      // fallback toast already handled
    }
    window.setTimeout(() => setSaved(false), 2200);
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
  const displayThumb = activeStripItem?.thumb ?? (isCurrentLoaded ? loadedPhoto.thumb : (photo?.thumb ?? ''));
  const photoSrc =
    isCurrentLoaded && retryKey > 0 && !loadedPhoto.url.startsWith('blob:')
      ? `${loadedPhoto.url}${loadedPhoto.url.includes('?') ? '&' : '?'}retry=${retryKey}`
      : isCurrentLoaded
        ? loadedPhoto.url
        : '';

  const menuItems: AlbumMenuItem[] = photo
    ? [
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
      ]
    : [];

  const tone = avatarTone(photo?.uploader || '家');

  return (
    <div className="r-page pa-viewer">
      <header className="pa-v-nav">
        <button type="button" className="pa-dark-btn" onClick={back} aria-label="返回">
          <ChevronLeft size={22} strokeWidth={2.2} />
        </button>
        {photo ? (
          <div className="pa-v-author">
            <span
              className="pa-av"
              style={{ width: 32, height: 32, background: tone.bg, color: tone.fg, fontSize: 13 }}
            >
              {(photo.uploader || '家').slice(0, 1)}
            </span>
            <div className="pa-v-author-text">
              <b>{photo.uploader || '家人'}</b>
              <small>{formatTime(photo.taken_at ?? photo.uploaded_at, false)}</small>
            </div>
          </div>
        ) : (
          <span />
        )}
        <AlbumGlassMenu dark items={menuItems} ariaLabel="照片更多操作" />
      </header>

      {error && <ErrorState message={error} onRetry={reload} />}
      {!error && !photo && (
        <div className="pa-v-stage">
          <Spinner />
        </div>
      )}

      {(photo || activeStripItem) && (
        <>
          <div className="pa-v-stage" data-no-drawer onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            <div key={id} className={`pa-v-frame${dir ? ` is-${dir}` : ''}`}>
              {isCurrentLoaded && loadedPhoto.fix_kind && <span className="pa-v-aigc">AI 生成 · 原图已保留</span>}
              {comparing && peer && isCurrentLoaded ? (
                <Compare
                  before={peer.mode === 'is-derived' ? peerUrl || peer.thumb : loadedPhoto.url}
                  after={peer.mode === 'is-derived' ? loadedPhoto.url : peerUrl || peer.thumb}
                />
              ) : imgFailed ? (
                <div className="album-retry-box dark" role="alert">
                  <p>原图加载失败，请检查网络后重试</p>
                  <Button
                    kind="ghost"
                    onClick={() => {
                      setImgFailed(false);
                      setFull(false);
                      setRetryKey((k) => k + 1);
                    }}
                  >
                    <RotateCcw size={16} /> 点此重试
                  </Button>
                </div>
              ) : (
                <>
                  {displayThumb && <img className="pa-v-img is-thumb" src={displayThumb} alt="" />}
                  {photoSrc && (
                    <img
                      key={`${id}-${retryKey}`}
                      className={`pa-v-img is-full${full ? ' is-ready' : ''}`}
                      src={photoSrc}
                      alt="照片"
                      onLoad={() => setFull(true)}
                      onError={() => setImgFailed(true)}
                    />
                  )}
                </>
              )}
            </div>
          </div>

          {strip.length > 1 && (
            <section className="pa-strip" ref={stripRef} data-no-drawer aria-label="照片胶片条">
              {strip.map((item, idx) => {
                const active = String(item.id) === String(id);
                return (
                  <button
                    key={item.id}
                    ref={active ? activeThumb : null}
                    type="button"
                    className={`pa-thumb${active ? ' is-active' : ''}`}
                    aria-label={`查看第 ${idx + 1} 张照片`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => jumpTo(idx)}
                  >
                    <img src={item.thumb} alt="" loading="lazy" decoding="async" />
                  </button>
                );
              })}
            </section>
          )}

          <div className="pa-v-dock">
            <button type="button" className="pa-v-act" aria-label="照片详情" onClick={() => setInfoOpen(true)}>
              <Info size={20} strokeWidth={2} />
            </button>
            <button
              type="button"
              className={`pa-save-pill${saved ? ' is-saved' : ''}`}
              onClick={() => void handleSave()}
            >
              {saved ? (
                <>
                  <Check size={17} strokeWidth={2.8} aria-hidden="true" />
                  已保存
                </>
              ) : (
                <>
                  <Download size={17} strokeWidth={2.3} aria-hidden="true" />
                  保存
                </>
              )}
            </button>
            {photo?.can_delete ? (
              <button type="button" className="pa-v-act is-del" aria-label="删除照片" onClick={() => setAsking(true)}>
                <Trash2 size={20} strokeWidth={2} />
              </button>
            ) : (
              <span style={{ width: 48 }} />
            )}
          </div>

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
                    <Link
                      key={p.id}
                      to={`/s/album/person/${p.id}`}
                      className="person"
                      onClick={() => setInfoOpen(false)}
                    >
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
        </>
      )}
    </div>
  );
}
