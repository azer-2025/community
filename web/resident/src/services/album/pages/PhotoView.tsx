import { ChevronLeft, Columns2, Images, Palette, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Spinner, useLoad, useTitle, useToast } from '../../../components';
import { deletePhoto, FIX_NAMES, type FixKind, formatSize, formatTime, getPhoto } from '../api';
import { Sheet } from '../sheet';
import { AddExistingPhoto } from './Collections';
import { Compare } from './Compare';
import { FixSheet } from './FixSheet';

/** 照片大图：支持原图/修复图同屏拖动对比、原图保留标识、加载失败重试及一键选入家庭共享相册（FE-38、FE-43）。 */
export default function PhotoView() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [photo, reload, error] = useLoad(() => getPhoto(id), [id]);
  const [full, setFull] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [peerUrl, setPeerUrl] = useState('');
  const [sharingSheet, setSharingSheet] = useState(false);
  const [fixing, setFixing] = useState<FixKind | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useTitle('照片');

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

  const back = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/s/album/', { replace: true });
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

  const photoSrc =
    photo && retryKey > 0 && !photo.url.startsWith('blob:')
      ? `${photo.url}${photo.url.includes('?') ? '&' : '?'}retry=${retryKey}`
      : (photo?.url ?? '');

  return (
    <div className="r-page album-view">
      <header className="album-view-nav">
        <button type="button" onClick={back} aria-label="返回">
          <ChevronLeft size={28} strokeWidth={2} />
        </button>
        {photo?.fix_kind && <span className="album-view-aigc">AI 生成 · 原图已保留</span>}
      </header>
      {error && <ErrorState message={error} onRetry={reload} />}
      {!error && !photo && <Spinner />}
      {photo && (
        <>
          <div className="album-view-img">
            {comparing && peer ? (
              <Compare
                before={peer.mode === 'is-derived' ? peerUrl || peer.thumb : photo.url}
                after={peer.mode === 'is-derived' ? photo.url : peerUrl || peer.thumb}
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
                {!full && <img src={photo.thumb} alt="" />}
                <img
                  key={`${photo.id}-${retryKey}`}
                  src={photoSrc}
                  alt="照片"
                  onLoad={() => setFull(true)}
                  onError={() => setImgFailed(true)}
                  hidden={!full}
                />
              </>
            )}
          </div>
          <div className="album-view-info">
            {photo.taken_at ? (
              <b>{formatTime(photo.taken_at)}</b>
            ) : (
              <b>
                没有拍摄时间<small>{formatTime(photo.uploaded_at, false)}上传，按上传时间排</small>
              </b>
            )}
            <span>
              {photo.uploader} {photo.fix_kind ? FIX_NAMES[photo.fix_kind] : '上传'} · {formatSize(photo.size)}
              {photo.source ? ' · 原照片完整保留未改动' : ''}
            </span>
            {(photo.people.length > 0 || photo.tags.length > 0 || photo.source || photo.derived.length > 0) && (
              <div className="album-view-chips">
                {photo.source && (
                  <Link to={`/s/album/photo/${photo.source.id}`} replace className="fixed">
                    看原照片
                  </Link>
                )}
                {photo.derived.map((d) => (
                  <Link key={d.id} to={`/s/album/photo/${d.id}`} className="fixed">
                    {FIX_NAMES[d.kind] ?? '修复'}后的
                  </Link>
                ))}
                {photo.people.map((p) => (
                  <Link key={p.id} to={`/s/album/person/${p.id}`} className="person">
                    {p.name || '未命名'}
                  </Link>
                ))}
                {photo.tags.map((t) => (
                  <Link key={t} to={`/s/album/scene/${encodeURIComponent(t)}`}>
                    # {t}
                  </Link>
                ))}
              </div>
            )}
            <div className="album-view-bar">
              {peer && (
                <button
                  type="button"
                  aria-pressed={comparing}
                  className={comparing ? 'on' : undefined}
                  onClick={() => setComparing((v) => !v)}
                >
                  <Columns2 size={22} strokeWidth={1.8} />
                  {comparing ? '退出对比' : '前后对比'}
                </button>
              )}
              <button type="button" onClick={() => setFixing('restore')}>
                <Sparkles size={22} strokeWidth={1.8} />
                修复
              </button>
              <button type="button" onClick={() => setFixing('colorize')}>
                <Palette size={22} strokeWidth={1.8} />
                上色
              </button>
              {photo.can_contribute && (
                <button type="button" onClick={() => setSharingSheet(true)}>
                  <Images size={22} strokeWidth={1.8} />
                  共享相册
                </button>
              )}
              {photo.can_delete && (
                <button type="button" onClick={() => setAsking(true)}>
                  <Trash2 size={22} strokeWidth={1.8} />
                  删除
                </button>
              )}
            </div>
          </div>
          {sharingSheet && (
            <Sheet title="加入家庭共享相册" onClose={() => setSharingSheet(false)}>
              <AddExistingPhoto key={photo.id} photo={photo.id} onAdded={() => setSharingSheet(false)} />
            </Sheet>
          )}
          {fixing && <FixSheet photo={photo} kind={fixing} onClose={() => setFixing(null)} />}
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
