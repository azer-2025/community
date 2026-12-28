import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup, Button, Emoji, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { createVideo, getVideoOptions, type Photo, pickVideoPhotos } from '../api';
import { AlbumHeader } from './PotluckUi';

const MUSIC_HINT: Record<string, string> = {
  warm: '舒缓、温馨',
  light: '轻松、明快',
  nostalgic: '慢一点、有点怀念',
  festive: '热闹、喜气',
  calm: '安安静静',
};

/** 挑出来的照片还没回来：3 列方格，不分月份，每格右上角一个勾 */
function PickSkeleton() {
  return (
    <Skeleton>
      <div className="album-grid album-pickgrid">
        {Array.from({ length: 9 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格
          <i key={i} className="sk album-sk-cell" aria-hidden />
        ))}
      </div>
    </Skeleton>
  );
}

/** 做回忆视频（选项还没回来）：小标题照常；年份胶囊、照片方格、标题输入框、两列配乐卡、底部按钮画成灰块 */
function VideoNewSkeleton() {
  return (
    <>
      <h3 className="album-sec">哪一年</h3>
      <Skeleton>
        <div className="album-chips">
          {[0, 1].map((i) => (
            <Sk key={i} w={76} h={60} r={14} />
          ))}
        </div>
      </Skeleton>
      <h3 className="album-sec album-sk-ln">
        用这些照片
        <Sk w={150} h={13} r={5} style={{ marginLeft: 8 }} />
      </h3>
      <PickSkeleton />
      <h3 className="album-sec">标题</h3>
      <Skeleton>
        <div className="album-field">
          <Sk w="52%" h={17} r={6} />
          <Sk w={30} h={13} r={5} style={{ marginLeft: 'auto' }} />
        </div>
      </Skeleton>
      <h3 className="album-sec">配乐</h3>
      <Skeleton>
        <div className="album-music">
          {[0, 1, 2, 3].map((i) => (
            <Sk key={i} w="100%" h={70} r={14} />
          ))}
        </div>
      </Skeleton>
      <p className="album-foot">配乐是社区自己合成的简单曲子，没有版权问题。</p>
      <Skeleton>
        <div className="album-submit">
          <Sk w="100%" h={50} r={12} />
        </div>
      </Skeleton>
    </>
  );
}

/** 做回忆视频（A5-31）：选年份 → 中台挑好照片（点掉不要的）→ 标题、配乐 → 排队。 */
export default function VideoNew() {
  const navigate = useNavigate();
  const [opts, reloadOpts, optsError] = useLoad(getVideoOptions, []);
  const [year, setYear] = useState<number | null>(null);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [pickError, setPickError] = useState('');
  const [off, setOff] = useState<Set<number>>(new Set());
  const [title, setTitle] = useState('');
  const [music, setMusic] = useState('warm');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (opts && year === null && opts.years.length) setYear(opts.years[0].year);
  }, [opts, year]);
  useEffect(() => {
    if (year === null) return;
    let alive = true;
    setPhotos(null);
    setPickError('');
    setOff(new Set());
    setTitle(`${year} 我们家的一年`);
    pickVideoPhotos(year).then(
      (r) => alive && setPhotos(r.items),
      (e: Error) => alive && setPickError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [year]);

  if (optsError)
    return (
      <div className="r-page pa-page">
        <AlbumHeader title="做回忆视频" />
        <ErrorState message={optsError} onRetry={reloadOpts} />
      </div>
    );
  if (!opts)
    return (
      <div className="r-page pa-page">
        <AlbumHeader title="做回忆视频" />
        <div className="r-scroll">
          <VideoNewSkeleton />
        </div>
      </div>
    );

  const chosen = (photos ?? []).filter((p) => !off.has(p.id));
  const few = chosen.length < opts.photos_min;
  const toggle = (id: number) =>
    setOff((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const submit = async () => {
    if (year === null) return;
    setBusy(true);
    setError('');
    try {
      const v = await createVideo({ year, title: title.trim(), music, photo_ids: chosen.map((p) => p.id) });
      navigate(`/s/album/videos/${v.id}`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="r-page pa-page">
      <AlbumHeader title="做回忆视频" />
      <div className="r-scroll">
        {opts.years.length === 0 ? (
          <p className="album-hint">相册里还没有照片，先传一些照片再来做视频。</p>
        ) : (
          <>
            <h3 className="album-sec">哪一年</h3>
            <div style={{ paddingInline: 16 }}>
              <AppleChipGroup
                options={opts.years.map((y) => ({
                  value: String(y.year),
                  label: `${y.year}`,
                  badge: `${y.photos}张`,
                }))}
                value={year ? String(year) : ''}
                onChange={(v) => setYear(Number(v))}
                ariaLabel="选择回忆视频年份"
                variant="chips"
                layout="scroll"
              />
            </div>

            <h3 className="album-sec">
              用这些照片<small>点一下去掉不要的，至少 {opts.photos_min} 张</small>
            </h3>
            {pickError && <ErrorState message={pickError} onRetry={() => setYear(year)} />}
            {!photos && !pickError && <PickSkeleton />}
            {photos && photos.length < opts.photos_min && (
              <p className="album-hint">
                这一年只有 {photos.length} 张照片，至少要 {opts.photos_min} 张，换一年试试。
              </p>
            )}
            {photos && photos.length > 0 && (
              <div className="album-grid album-pickgrid">
                {photos.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`album-cell pick${off.has(p.id) ? ' off' : ''}`}
                    aria-pressed={!off.has(p.id)}
                    onClick={() => toggle(p.id)}
                  >
                    <img src={p.thumb} alt="" loading="lazy" decoding="async" />
                    <span className="album-tick">{!off.has(p.id) && <Check size={14} strokeWidth={3} />}</span>
                  </button>
                ))}
              </div>
            )}

            <h3 className="album-sec">标题</h3>
            <div className="album-field">
              <input
                value={title}
                maxLength={opts.title_max}
                onChange={(e) => setTitle(e.target.value)}
                aria-label="视频标题"
              />
              <small>
                {title.trim().length}/{opts.title_max}
              </small>
            </div>

            <h3 className="album-sec">配乐</h3>
            <div className="album-music">
              {opts.music.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={m.key === music}
                  className={m.key === music ? 'on' : ''}
                  onClick={() => setMusic(m.key)}
                >
                  <Emoji e="🎵" size={20} />
                  <b>{m.name}</b>
                  <small>{MUSIC_HINT[m.key] ?? ''}</small>
                </button>
              ))}
            </div>
            <p className="album-foot">配乐是社区自己合成的简单曲子，没有版权问题。</p>

            <div className="album-submit">
              {error && (
                <p className="album-sheet-err" role="alert">
                  {error}
                </p>
              )}
              <Button block loading={busy} disabled={few || !title.trim()} onClick={submit}>
                {few ? `至少选 ${opts.photos_min} 张` : `用 ${chosen.length} 张照片做 ${opts.seconds} 秒视频`}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
