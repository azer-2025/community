import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState, Loading, useLoad, useTitle } from '../../../components';
import { formatSize, formatTime, getPhoto } from '../api';

/** 照片大图：先显示缩略图，原图下好了再换上；底部写拍摄时间、谁传的、多大。 */
export default function PhotoView() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [photo, reload, error] = useLoad(() => getPhoto(id), [id]);
  const [full, setFull] = useState(false);
  useTitle('照片');
  const back = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/s/album/', { replace: true });
  };
  return (
    <div className="r-page album-view">
      <header className="album-view-nav">
        <button type="button" onClick={back} aria-label="返回">
          <ChevronLeft size={28} strokeWidth={2} />
        </button>
      </header>
      {error && <ErrorState message={error} onRetry={reload} />}
      {!error && !photo && <Loading variant="spinner" />}
      {photo && (
        <>
          <div className="album-view-img">
            {!full && <img src={photo.thumb} alt="" />}
            <img src={photo.url} alt="照片" onLoad={() => setFull(true)} hidden={!full} />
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
              {photo.uploader} 上传 · {formatSize(photo.size)}
            </span>
            {(photo.people.length > 0 || photo.tags.length > 0) && (
              <div className="album-view-chips">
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
          </div>
        </>
      )}
    </div>
  );
}
