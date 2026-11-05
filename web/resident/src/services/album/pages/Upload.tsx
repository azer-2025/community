import { CircleAlert, Image as ImageIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, useLoad } from '../../../components';
import { formatSize, getSummary } from '../api';
import { type Item, retry, useQueue } from '../queue';
import { Picker } from './Picker';
import { SpaceBar } from './SpaceBar';

function Row({ it }: { it: Item }) {
  return (
    <li className="album-up">
      {it.thumb ? (
        <img src={it.thumb} alt="" />
      ) : (
        <span className={`album-up-ph${it.status === 'fail' || it.status === 'skip' ? ' bad' : ''}`}>
          {it.status === 'fail' || it.status === 'skip' ? (
            <CircleAlert size={22} strokeWidth={1.8} />
          ) : (
            <ImageIcon size={22} strokeWidth={1.6} />
          )}
        </span>
      )}
      <div className="album-up-tx">
        <b>{it.file.name}</b>
        {it.status === 'ok' && <small className="ok">已上传{it.noTime ? ' · 没有拍摄时间，按上传时间排' : ''}</small>}
        {it.status === 'wait' && <small>{formatSize(it.file.size)} · 等待上传</small>}
        {it.status === 'up' && (
          <>
            <small>
              {formatSize(it.file.size)} · {it.percent}%
            </small>
            <div className="album-bar thin">
              <i style={{ width: `${it.percent}%` }} />
            </div>
          </>
        )}
        {(it.status === 'fail' || it.status === 'skip') && <small className="bad">{it.message}</small>}
      </div>
      {it.status === 'fail' && it.retryable && (
        <Button kind="ghost" className="album-retry" onClick={() => retry(it.key)}>
          重传
        </Button>
      )}
    </li>
  );
}

/** 上传照片（原型 A1-50「上传照片」）：每张的进度、没传上的原因和重传、传完后的家庭空间。 */
export default function Upload() {
  const navigate = useNavigate();
  const { items, space } = useQueue();
  const [summary, reload, error] = useLoad(getSummary, []);
  const busy = items.some((it) => it.status === 'up' || it.status === 'wait');
  const ok = items.filter((it) => it.status === 'ok').length;
  const bad = items.filter((it) => it.status === 'fail' || it.status === 'skip').length;
  const upload = summary?.upload;
  // 队列不依赖接口，选好照片马上显示；说明、空间、「再选几张」等相册信息回来再出
  return (
    <div className="r-page">
      <NavBar title="上传照片" />
      <div className="r-scroll">
        {upload && (
          <p className="album-tip">
            一次最多选 {upload.batch_max} 张，单张不超过 {upload.photo_max_mb}{' '}
            MB。拍摄时间从照片里读；扫描的老照片没有拍摄时间，按上传时间排。
          </p>
        )}
        <p className="album-up-sum">
          {!items.length
            ? '还没选照片'
            : busy
              ? '正在上传，可以先离开这个页面'
              : `已上传 ${ok} 张${bad ? `，${bad} 张没传上` : ''}`}
        </p>
        {items.length > 0 && (
          <ul className="r-card album-ups">
            {items.map((it) => (
              <Row key={it.key} it={it} />
            ))}
          </ul>
        )}
        {error && <ErrorState message={error} onRetry={reload} />}
        {summary && <SpaceBar space={space ?? summary.space} />}
      </div>
      <div className="album-actions">
        {upload ? (
          <Picker limits={upload} className="r-btn ghost" label="再选几张">
            {items.length ? '再选几张' : '选照片'}
          </Picker>
        ) : (
          <Button kind="ghost" disabled>
            再选几张
          </Button>
        )}
        <Button disabled={busy} onClick={() => navigate('/s/album/', { replace: true })}>
          {busy ? '上传中…' : '完成'}
        </Button>
      </div>
    </div>
  );
}
