import { ChevronLeft, Palette, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Spinner, useLoad, useTitle, useToast } from '../../../components';
import { deletePhoto, FIX_NAMES, type FixKind, formatSize, formatTime, getPhoto } from '../api';
import { Sheet } from '../sheet';
import { AddExistingPhoto } from './Collections';
import { FixSheet } from './FixSheet';

/** 照片大图：先显示缩略图，原图下好了再换上；底部写拍摄时间、谁传的、多大；修复、上色、删除（A4-31、A4-32、A5-34）。 */
export default function PhotoView() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [photo, reload, error] = useLoad(() => getPhoto(id), [id]);
  const [full, setFull] = useState(false);
  const [fixing, setFixing] = useState<FixKind | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useTitle('照片');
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
  return (
    <div className="r-page album-view">
      <header className="album-view-nav">
        <button type="button" onClick={back} aria-label="返回">
          <ChevronLeft size={28} strokeWidth={2} />
        </button>
      </header>
      {error && <ErrorState message={error} onRetry={reload} />}
      {!error && !photo && <Spinner />}
      {photo && (
        <>
          <div className="album-view-img">
            {!full && <img src={photo.thumb} alt="" />}
            <img key={photo.url} src={photo.url} alt="照片" onLoad={() => setFull(true)} hidden={!full} />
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
                    {FIX_NAMES[d.kind]}后的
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
              <button type="button" onClick={() => setFixing('restore')}>
                <Sparkles size={22} strokeWidth={1.8} />
                修复
              </button>
              <button type="button" onClick={() => setFixing('colorize')}>
                <Palette size={22} strokeWidth={1.8} />
                上色
              </button>
              {photo.can_delete && (
                <button type="button" onClick={() => setAsking(true)}>
                  <Trash2 size={22} strokeWidth={1.8} />
                  删除
                </button>
              )}
            </div>
          </div>
          {photo.can_contribute && (
            <div className="album-book-add">
              <AddExistingPhoto key={photo.id} photo={photo.id} />
            </div>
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
