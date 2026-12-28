import { ArrowRight, ChevronLeft, Download, Grid2x2, Heart, Images, Layers, RotateCcw, Sparkles } from 'lucide-react';
import { type CSSProperties, type PointerEvent as RPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useToast } from '../../../components';
import type { Photo } from '../api';
import { avatarTone, MemberAvatarStack } from './PotluckUi';
import './shared-roll.css';

type Stage = 'closed' | 'perspectives' | 'viewer' | 'postcard' | 'strips';
type StripLayout = 'ring' | 'carousel' | 'stack';
type StampId = 'sunset' | 'sail' | 'citrus' | 'camp';

interface PerspectiveRoll {
  id: string;
  name: string;
  avatarText: string;
  stamp: StampId;
  photos: Photo[];
}

const STAMPS: { id: StampId; label: string; bg: string }[] = [
  { id: 'sunset', label: '日落海湾', bg: '#FFF7ED' },
  { id: 'sail', label: '扬帆出海', bg: '#EFF6FF' },
  { id: 'citrus', label: '夏日柑橘', bg: '#FEFCE8' },
  { id: 'camp', label: '山野露营', bg: '#FDF2F8' },
];

const LIKES_KEY = 'hys-album-roll-likes';

function StampSvg({ id, size = 36 }: { id: StampId; size?: number }) {
  return (
    <svg width={size} height={Math.round(size * 1.12)} viewBox="0 0 40 44" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="36"
        height="40"
        rx="4"
        fill="#ffffff"
        stroke="#e4e4e7"
        strokeWidth="1.5"
        strokeDasharray="3 2"
      />
      {id === 'sunset' && (
        <>
          <rect x="6" y="6" width="28" height="32" rx="2" fill="#FEF3C7" />
          <circle cx="20" cy="21" r="7" fill="#F97316" />
          <path d="M6 26 Q13 23 20 26 T34 26 L34 38 L6 38 Z" fill="#0284C7" />
        </>
      )}
      {id === 'sail' && (
        <>
          <rect x="6" y="6" width="28" height="32" rx="2" fill="#E0F2FE" />
          <path d="M20 11 L29 27 L20 27 Z" fill="#2563EB" />
          <path d="M19 15 L12 27 L19 27 Z" fill="#60A5FA" />
          <path d="M10 29 L30 29 L27 33 L13 33 Z" fill="#1E3A8A" />
        </>
      )}
      {id === 'citrus' && (
        <>
          <rect x="6" y="6" width="28" height="32" rx="2" fill="#FEF9C3" />
          <circle cx="17" cy="25" r="7" fill="#FACC15" />
          <circle cx="25" cy="21" r="5.5" fill="#FDE047" />
          <path d="M18 16 Q21 10 26 13 Q22 17 18 16 Z" fill="#16A34A" />
        </>
      )}
      {id === 'camp' && (
        <>
          <rect x="6" y="6" width="28" height="32" rx="2" fill="#FCE7F3" />
          <path d="M20 12 L31 32 L9 32 Z" fill="#F97316" />
          <path d="M20 21 L25 32 L15 32 Z" fill="#7C2D12" />
          <circle cx="27" cy="14" r="3" fill="#FDE047" />
        </>
      )}
    </svg>
  );
}

function formatPhotoMeta(p: Photo | undefined) {
  if (!p) return { title: '家的记忆', date: '', time: '' };
  const raw = p.taken_at || p.uploaded_at;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return { title: p.month || '家的记忆', date: p.month || '', time: '' };
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const period =
    d.getHours() < 11 ? '晨光时刻' : d.getHours() < 14 ? '午间小记' : d.getHours() < 18 ? '午后漫游' : '傍晚灯火';
  return {
    title: period,
    date: `${mm}月${dd}日`,
    time: `${hh}:${mi}`,
  };
}

function buildPerspectives(photos: Photo[], members: string[]): PerspectiveRoll[] {
  if (!photos.length) return [];
  const names = members.length >= 2 ? members.slice(0, 4) : [members[0] || '我', '家庭相聚', '日常光影', '旅途留念'];
  const bucketCount = Math.min(4, Math.max(2, Math.min(names.length, Math.ceil(photos.length / 2))));
  const buckets: Photo[][] = Array.from({ length: bucketCount }, () => []);
  photos.forEach((p, idx) => {
    buckets[idx % bucketCount].push(p);
  });
  return buckets
    .map((list, idx) => {
      const name = names[idx] || `视角 ${idx + 1}`;
      const isMember = idx < members.length && members.length >= 2;
      return {
        id: `roll-${idx}`,
        name: isMember ? `${name}的胶卷` : idx === 0 && members[0] ? `${members[0]}的胶卷` : name,
        avatarText: name.slice(0, 1),
        stamp: STAMPS[idx % STAMPS.length].id,
        photos: list,
      };
    })
    .filter((b) => b.photos.length > 0);
}

async function exportPostcardPng(photo: Photo, title: string, subtitle: string, note: string, flipped: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1380;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#FDFCF8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  try {
    const img = await loadImg(photo.thumb);
    if (!flipped) {
      const pad = 44;
      const boxW = canvas.width - pad * 2;
      const boxH = canvas.height - pad * 2 - 110;
      const ratio = Math.max(boxW / img.width, boxH / img.height);
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, pad, boxW, boxH, 16);
      ctx.clip();
      ctx.drawImage(img, pad + (boxW - dw) / 2, pad + (boxH - dh) / 2, dw, dh);
      const grad = ctx.createLinearGradient(0, pad + boxH - 260, 0, pad + boxH);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.48)');
      ctx.fillStyle = grad;
      ctx.fillRect(pad, pad + boxH - 260, boxW, 260);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'italic 40px Georgia, serif';
      ctx.fillText('Greetings from', pad + 44, pad + boxH - 120);
      ctx.font = 'bold 88px Georgia, serif';
      ctx.fillText(title, pad + 44, pad + boxH - 36);
      ctx.restore();

      ctx.fillStyle = '#71717A';
      ctx.font = '600 32px -apple-system, sans-serif';
      ctx.fillText(subtitle, pad, canvas.height - 54);
    } else {
      ctx.fillStyle = '#18181B';
      ctx.font = 'bold 54px Georgia, serif';
      ctx.fillText('POSTA', 76, 130);
      ctx.fillStyle = '#71717A';
      ctx.font = '600 26px -apple-system, sans-serif';
      ctx.fillText('SHARED ROLL POSTCARD', 76, 174);
      ctx.fillStyle = '#C2410C';
      ctx.font = '600 34px -apple-system, sans-serif';
      ctx.fillText(subtitle, 76, 270);

      ctx.strokeStyle = 'rgba(17,24,39,0.12)';
      ctx.lineWidth = 2;
      for (let y = 370; y <= 920; y += 92) {
        ctx.beginPath();
        ctx.moveTo(76, y);
        ctx.lineTo(canvas.width - 76, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#27272A';
      ctx.font = 'italic 46px Georgia, serif';
      const lines = (note || '这一刻值得珍藏。').split('\n');
      lines.slice(0, 6).forEach((ln, i) => {
        ctx.fillText(ln, 82, 355 + i * 92);
      });
      ctx.drawImage(img, 76, 1080, 140, 140);
      ctx.fillStyle = '#18181B';
      ctx.font = 'bold 34px -apple-system, sans-serif';
      ctx.fillText(title, 246, 1140);
    }
  } catch {
    // 跨域降级仍可导出文字版明信片
  }

  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = `postcard-${photo.id}.png`;
  a.click();
}

export function SharedRollHome({
  photos,
  totalCount,
  members,
  house,
  onOpenWall,
}: {
  photos: Photo[];
  totalCount: number;
  members: string[];
  house: string;
  onOpenWall: () => void;
}) {
  const toast = useToast();
  const [bloomed, setBloomed] = useState(false);
  const [angle, setAngle] = useState(0);
  const dragRef = useRef<{ lastAngle: number; cx: number; cy: number } | null>(null);

  const [stage, setStage] = useState<Stage>('closed');
  const [peekId, setPeekId] = useState<string | null>(null);
  const [activeRollIdx, setActiveRollIdx] = useState(0);
  const [slideIdx, setSlideIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [stamp, setStamp] = useState<StampId>('citrus');
  const [note, setNote] = useState('数到三一起笑，风吹过来的时候，这一刻刚刚好。\n\n留给未来的我们');
  const [stripLayout, setStripLayout] = useState<StripLayout>('ring');
  const [activeStrip, setActiveStrip] = useState(0);
  const [likes, setLikes] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(LIKES_KEY) || '[]') as number[];
    } catch {
      return [];
    }
  });

  const wheelRef = useRef<HTMLDivElement>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setBloomed(true), 60);
    return () => window.clearTimeout(t);
  }, []);

  const wheelPhotos = useMemo(() => photos.slice(0, 12), [photos]);
  const perspectives = useMemo(() => buildPerspectives(photos, members), [photos, members]);
  const activeRoll = perspectives[activeRollIdx] ?? perspectives[0];
  const rollPhotos = activeRoll?.photos ?? photos;
  const activePhoto = rollPhotos[slideIdx] ?? rollPhotos[0] ?? photos[0];

  const strips = useMemo(() => {
    if (!photos.length) return [];
    const out: Photo[][] = [];
    for (let i = 0; i < photos.length; i += 3) {
      const chunk = photos.slice(i, i + 3);
      while (chunk.length < 3) chunk.push(photos[(i + chunk.length) % photos.length]);
      out.push(chunk);
      if (out.length >= 8) break;
    }
    return out;
  }, [photos]);

  const dateSpan = useMemo(() => {
    if (!photos.length) return house || '汉阳澍社区';
    const first = photos[photos.length - 1]?.month;
    const last = photos[0]?.month;
    const range = first && last && first !== last ? `${first} – ${last}` : last || '近期回忆';
    return `${range} · ${house || '汉阳澍社区'}`;
  }, [photos, house]);

  const memberLabel = useMemo(() => {
    if (!members.length) return '家庭成员共享';
    if (members.length <= 4) return members.join('、');
    return `${members.slice(0, 3).join('、')} 等 ${members.length} 人`;
  }, [members]);

  const onWheelDown = (e: RPointerEvent) => {
    const el = wheelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    dragRef.current = {
      lastAngle: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI,
      cx,
      cy,
    };
    el.setPointerCapture(e.pointerId);
  };

  const onWheelMove = (e: RPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const cur = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI;
    let delta = cur - d.lastAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    d.lastAngle = cur;
    setAngle((a) => a + delta);
  };

  const onWheelUp = () => {
    dragRef.current = null;
  };

  const toggleLike = (id: number) => {
    setLikes((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(LIKES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const jumpSlide = (idx: number) => {
    setSlideIdx(idx);
    const el = carouselRef.current;
    const child = el?.children[idx] as HTMLElement | undefined;
    if (child) child.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  };

  const meta = formatPhotoMeta(activePhoto);

  return (
    <>
      <section className="sr-home" aria-label="共享胶卷首页">
        <span className="sr-eyebrow">SHARED ROLL · 共享胶卷</span>
        <h2 className="sr-title">家庭全部回忆</h2>
        <p className="sr-sub">{dateSpan}</p>

        <div
          ref={wheelRef}
          className={`sr-wheel-stage${bloomed ? ' is-bloomed' : ''}`}
          onPointerDown={onWheelDown}
          onPointerMove={onWheelMove}
          onPointerUp={onWheelUp}
          onPointerCancel={onWheelUp}
        >
          <div className="sr-wheel-rotor" style={{ transform: `rotate(${angle}deg)` }}>
            {wheelPhotos.map((p, idx) => {
              const deg = (360 / Math.max(1, wheelPhotos.length)) * idx;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="sr-wheel-card"
                  style={
                    {
                      '--idx': idx,
                      '--ang': `${deg}deg`,
                      '--rad': wheelPhotos.length <= 6 ? '96px' : '112px',
                    } as CSSProperties
                  }
                  onClick={() => {
                    setActiveRollIdx(0);
                    setSlideIdx(idx % Math.max(1, rollPhotos.length));
                    setStage('viewer');
                  }}
                >
                  <img src={p.thumb} alt="" loading="lazy" />
                </button>
              );
            })}
          </div>
          <div className="sr-wheel-center">
            <span className="sr-wheel-num">{totalCount}</span>
            <span className="sr-wheel-unit">张照片</span>
          </div>
        </div>

        <div className="sr-members-bar">
          <MemberAvatarStack members={members} size={30} />
          <span className="sr-members-names">{memberLabel}</span>
        </div>

        <button
          type="button"
          className="sr-cta-btn"
          onClick={() => {
            if (!photos.length) {
              toast('先上传几张照片就能开启共享胶卷啦');
              return;
            }
            setStage('perspectives');
          }}
        >
          <span>打开胶卷</span>
          <ArrowRight size={17} strokeWidth={2.3} />
        </button>

        <div className="sr-quick-links">
          <button type="button" className="sr-quick-pill" onClick={onOpenWall}>
            <Images size={14} strokeWidth={2.2} />
            <span>照片墙</span>
          </button>
          <button
            type="button"
            className="sr-quick-pill"
            onClick={() => {
              if (!photos.length) return;
              setStripLayout('ring');
              setStage('strips');
            }}
          >
            <Layers size={14} strokeWidth={2.2} />
            <span>胶片条</span>
          </button>
          <Link to="/s/album/collections" className="sr-quick-pill">
            <Sparkles size={14} strokeWidth={2.2} />
            <span>共享相册集</span>
          </Link>
        </div>
      </section>

      {stage !== 'closed' &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={`sr-overlay${stage === 'strips' ? ' is-strips' : ''}`} data-no-drawer>
            {/* Screen 2: 家人视角毛玻璃邮票信封 */}
            {stage === 'perspectives' && (
              <>
                <header className="sr-topbar">
                  <button type="button" className="sr-icon-btn" aria-label="返回" onClick={() => setStage('closed')}>
                    <ChevronLeft size={21} strokeWidth={2.2} />
                  </button>
                  <div className="sr-top-meta">
                    <small>家庭全部回忆</small>
                  </div>
                  <button type="button" className="sr-top-pill" onClick={() => setStage('strips')}>
                    <span>胶片条 ›</span>
                  </button>
                </header>
                <div className="sr-persp-body">
                  <div className="sr-persp-head">
                    <h2>{perspectives.length} 个家庭视角</h2>
                    <p>{totalCount} 张照片 · 点按信封展开胶卷</p>
                  </div>
                  <div className="sr-env-grid">
                    {perspectives.map((roll, idx) => {
                      const tone = avatarTone(roll.name);
                      const top3 = roll.photos.slice(0, 3);
                      return (
                        <button
                          key={roll.id}
                          type="button"
                          className={`sr-env-card${peekId === roll.id ? ' is-peek' : ''}`}
                          onPointerEnter={() => setPeekId(roll.id)}
                          onPointerLeave={() => setPeekId(null)}
                          onClick={() => {
                            setActiveRollIdx(idx);
                            setSlideIdx(0);
                            setStamp(roll.stamp);
                            setStage('viewer');
                          }}
                        >
                          <div className="sr-env-stage">
                            <div className="sr-env-photos">
                              {top3.map((p, pi) => (
                                <img key={p.id} src={p.thumb} alt="" className={`sr-env-photo p${pi}`} />
                              ))}
                            </div>
                            <div className="sr-env-pocket">
                              <span
                                className="sr-env-av"
                                style={{ background: tone.bg, color: tone.fg }}
                                aria-hidden="true"
                              >
                                {roll.avatarText}
                              </span>
                              <span className="sr-env-stamp">
                                <StampSvg id={roll.stamp} size={34} />
                              </span>
                            </div>
                          </div>
                          <span className="sr-env-name">{roll.name}</span>
                          <span className="sr-env-count">{roll.photos.length} 张照片</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* Screen 3: 胶卷沉浸卡片浏览器 */}
            {stage === 'viewer' && activePhoto && (
              <>
                <header className="sr-topbar">
                  <button
                    type="button"
                    className="sr-icon-btn"
                    aria-label="返回"
                    onClick={() => setStage('perspectives')}
                  >
                    <ChevronLeft size={21} strokeWidth={2.2} />
                  </button>
                  <div className="sr-top-meta">
                    <b>{activeRoll?.name || '家庭胶卷'}</b>
                    <small>家庭全部回忆</small>
                  </div>
                  <button
                    type="button"
                    className={`sr-icon-btn${likes.includes(activePhoto.id) ? ' is-liked' : ''}`}
                    aria-label="收藏照片"
                    onClick={() => toggleLike(activePhoto.id)}
                  >
                    <Heart
                      size={19}
                      strokeWidth={2.1}
                      fill={likes.includes(activePhoto.id) ? 'currentColor' : 'none'}
                    />
                  </button>
                </header>

                <div className="sr-viewer-body">
                  <div
                    ref={carouselRef}
                    className="sr-carousel"
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      const step = Math.max(1, el.clientWidth - 38);
                      const idx = Math.round(el.scrollLeft / step);
                      if (idx >= 0 && idx < rollPhotos.length && idx !== slideIdx) {
                        setSlideIdx(idx);
                      }
                    }}
                  >
                    {rollPhotos.map((p, i) => (
                      <div key={p.id} className={`sr-slide${i === slideIdx ? '' : ' is-side'}`}>
                        <img src={p.thumb} alt="" />
                      </div>
                    ))}
                  </div>

                  <div className="sr-slide-caption">
                    <h3>{meta.title}</h3>
                    <p>
                      {meta.date} {meta.time && `· ${meta.time}`}
                    </p>
                  </div>

                  <nav className="sr-arc-rail" aria-label="照片缩略图">
                    {rollPhotos.map((p, i) => {
                      const diff = i - slideIdx;
                      const arcY = Math.min(18, Math.abs(diff) * Math.abs(diff) * 3.5);
                      const arcR = Math.max(-16, Math.min(16, diff * 6));
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`sr-arc-thumb${i === slideIdx ? ' is-on' : ''}`}
                          style={{ '--arc-y': `${arcY}px`, '--arc-r': `${arcR}deg` } as CSSProperties}
                          onClick={() => jumpSlide(i)}
                        >
                          <img src={p.thumb} alt="" />
                        </button>
                      );
                    })}
                  </nav>

                  <div className="sr-viewer-foot">
                    <div className="sr-progress-box">
                      <span className="sr-progress-num">
                        {String(slideIdx + 1).padStart(2, '0')}{' '}
                        <span>/ {String(rollPhotos.length).padStart(2, '0')}</span>
                      </span>
                      <div className="sr-progress-track">
                        <div
                          className="sr-progress-fill"
                          style={{ width: `${((slideIdx + 1) / Math.max(1, rollPhotos.length)) * 100}%` }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sr-cta-btn"
                      style={{ minWidth: 168, height: 48, fontSize: 14.5 }}
                      onClick={() => {
                        setFlipped(false);
                        setStage('postcard');
                      }}
                    >
                      <span>制作明信片</span>
                      <ArrowRight size={16} strokeWidth={2.3} />
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Screen 4: 3D 可翻转明信片工坊 */}
            {stage === 'postcard' && activePhoto && (
              <>
                <header className="sr-topbar">
                  <button type="button" className="sr-icon-btn" aria-label="返回" onClick={() => setStage('viewer')}>
                    <ChevronLeft size={21} strokeWidth={2.2} />
                  </button>
                  <div className="sr-top-meta">
                    <b>明信片工坊</b>
                    <small>
                      {meta.title} · {activeRoll?.name}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="sr-top-pill"
                    onClick={() => {
                      setStripLayout('ring');
                      setStage('strips');
                    }}
                  >
                    <span>胶片条 ›</span>
                  </button>
                </header>

                <div className="sr-postcard-body">
                  <div className="sr-printer-slot" aria-hidden="true" />
                  <div className="sr-pc-scene">
                    <div className={`sr-pc-card${flipped ? ' is-flipped' : ''}`}>
                      <div className="sr-pc-face">
                        <div className="sr-pc-front-img">
                          <img src={activePhoto.thumb} alt="" />
                          <div className="sr-pc-front-overlay">
                            <small>Greetings from</small>
                            <b>{house || '汉阳澍'}</b>
                          </div>
                        </div>
                        <div className="sr-pc-front-foot">
                          <span>{meta.title}</span>
                          <span>
                            {meta.date} · {meta.time}
                          </span>
                        </div>
                      </div>

                      <div className="sr-pc-face sr-pc-back">
                        <div className="sr-pc-back-top">
                          <div className="sr-pc-posta">
                            POSTA
                            <small>FAMILY MAIL</small>
                          </div>
                          <div className="sr-pc-stamp-area">
                            <span className="sr-pc-postmark">HYS</span>
                            <StampSvg id={stamp} size={48} />
                          </div>
                        </div>
                        <div className="sr-pc-date-tag">
                          {meta.title} · {meta.date}
                        </div>
                        <textarea
                          className="sr-pc-note"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          aria-label="明信片寄语"
                        />
                        <div className="sr-pc-back-foot">
                          <img src={activePhoto.thumb} alt="" />
                          <div>
                            <b>家庭全部回忆</b>
                            NO. {String(slideIdx + 1).padStart(2, '0')} / {String(totalCount).padStart(2, '0')}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="sr-stamp-bar" role="radiogroup" aria-label="选择邮票">
                    {STAMPS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`sr-stamp-pick${stamp === s.id ? ' is-on' : ''}`}
                        aria-label={s.label}
                        onClick={() => setStamp(s.id)}
                      >
                        <StampSvg id={s.id} size={28} />
                      </button>
                    ))}
                  </div>
                  <p className="sr-stamp-hint">选择邮票 · 翻到背面可编辑寄语</p>

                  <div className="sr-pc-actions">
                    <button type="button" className="sr-btn-outline" onClick={() => setFlipped((f) => !f)}>
                      <RotateCcw size={15} strokeWidth={2.2} />
                      <span>{flipped ? '看正面' : '翻转明信片'}</span>
                    </button>
                    <button
                      type="button"
                      className="sr-btn-solid"
                      onClick={() => {
                        void exportPostcardPng(
                          activePhoto,
                          house || '汉阳澍',
                          `${meta.title} · ${meta.date}`,
                          note,
                          flipped,
                        ).then(() => toast('明信片已保存到相册'));
                      }}
                    >
                      <span>保存明信片</span>
                      <Download size={15} strokeWidth={2.3} />
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Screen 5: 3联胶片条工坊 */}
            {stage === 'strips' && (
              <>
                <header className="sr-topbar">
                  <button
                    type="button"
                    className="sr-icon-btn"
                    aria-label="返回"
                    onClick={() => setStage('perspectives')}
                  >
                    <ChevronLeft size={21} strokeWidth={2.2} />
                  </button>
                  <div className="sr-top-meta">
                    <b>胶片条</b>
                    <small>
                      {stripLayout === 'carousel'
                        ? `第 ${String(activeStrip + 1).padStart(2, '0')} / ${String(strips.length).padStart(2, '0')} 条`
                        : `共 ${String(strips.length).padStart(2, '0')} 条胶片`}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="sr-icon-btn"
                    aria-label="切换排列形态"
                    onClick={() =>
                      setStripLayout((m) => (m === 'ring' ? 'carousel' : m === 'carousel' ? 'stack' : 'ring'))
                    }
                  >
                    <Grid2x2 size={18} strokeWidth={2.1} />
                  </button>
                </header>

                <div className="sr-strips-body">
                  <div className="sr-strips-stage">
                    {strips.map((group, idx) => {
                      let transform = '';
                      let opacity = 1;
                      let zIndex = 10;
                      if (stripLayout === 'ring') {
                        const rad = ((idx / Math.max(1, strips.length)) * 360 - 90) * (Math.PI / 180);
                        const rx = Math.round(Math.cos(rad) * 116);
                        const ry = Math.round(Math.sin(rad) * 144);
                        transform = `translate3d(${rx}px, ${ry}px, 0) scale(0.36)`;
                        zIndex = idx === activeStrip ? 20 : 10;
                      } else if (stripLayout === 'carousel') {
                        const diff = idx - activeStrip;
                        transform = `translate3d(${diff * 238}px, 0, 0) scale(${diff === 0 ? 1 : 0.86})`;
                        opacity = Math.abs(diff) > 1 ? 0 : diff === 0 ? 1 : 0.55;
                        zIndex = diff === 0 ? 30 : 10;
                      } else {
                        const offset = (idx - activeStrip + strips.length) % strips.length;
                        const rot = offset === 0 ? 0 : offset % 2 === 1 ? -5 - offset : 5 + offset;
                        transform = `translate3d(${offset * 2}px, ${offset * 2}px, 0) rotate(${rot}deg) scale(${Math.max(0.88, 1 - offset * 0.025)})`;
                        opacity = offset > 4 ? 0 : 1;
                        zIndex = 30 - offset;
                      }

                      return (
                        <button
                          key={`strip-${group[0]?.id ?? idx}`}
                          type="button"
                          className="sr-strip-card"
                          style={{ transform, opacity, zIndex, border: 0, textAlign: 'left' }}
                          onClick={() => {
                            setActiveStrip(idx);
                            if (stripLayout === 'ring') setStripLayout('carousel');
                            else if (stripLayout === 'stack') setActiveStrip((idx + 1) % strips.length);
                          }}
                        >
                          {(['a', 'b', 'c'] as const).map((slot, pi) => {
                            const p = group[pi];
                            return p ? <img key={`${p.id}-${slot}`} src={p.thumb} alt="" /> : null;
                          })}
                          <div className="sr-strip-foot">
                            <span>{house || 'HYS'}</span>
                            <span>
                              {String(idx + 1).padStart(2, '0')} / {String(strips.length).padStart(2, '0')}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <p className="sr-strips-title">
                      {stripLayout === 'ring'
                        ? '全部回忆胶片'
                        : stripLayout === 'stack'
                          ? '点击翻阅胶片叠'
                          : formatPhotoMeta(strips[activeStrip]?.[0]).title}
                    </p>
                    <div className="sr-strips-dock">
                      {strips.map((group, idx) => (
                        <button
                          key={`dock-${group[0]?.id ?? idx}`}
                          type="button"
                          className={`sr-dock-thumb${idx === activeStrip ? ' is-on' : ''}`}
                          onClick={() => {
                            setActiveStrip(idx);
                            if (stripLayout === 'ring') setStripLayout('carousel');
                          }}
                        >
                          <img src={group[0]?.thumb} alt="" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
