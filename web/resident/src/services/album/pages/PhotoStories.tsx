import { Mic, PencilLine, Play, RotateCcw, Sparkles, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, tokenStore } from '../../../api/client';
import { Button, ErrorState, Spinner, useLoad, useToast } from '../../../components';
import { Sheet } from '../sheet';

const AUDIO_TYPES: [string, string][] = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/webm', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg;codecs=opus', 'ogg'],
];
const STORY_MAX_SECONDS = 60;
const BARS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

function pickAudioType(): [string, string] | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return AUDIO_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? ['', 'webm'];
}

function StoryRecorder({
  busy,
  onDone,
}: {
  busy: boolean;
  onDone: (audio: Blob, ext: string, duration: number) => void;
}) {
  const toast = useToast();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [levels, setLevels] = useState<number[]>(() => BARS.map(() => 22));
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef(0);
  const raf = useRef(0);
  const audioCtx = useRef<AudioContext | null>(null);
  const elapsedRef = useRef(0);
  const mounted = useRef(false);
  const type = pickAudioType();

  const cleanupMeter = () => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    if (audioCtx.current) {
      void audioCtx.current.close().catch(() => undefined);
      audioCtx.current = null;
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: unmount cleanup only
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearInterval(timer.current);
      cleanupMeter();
      if (rec.current?.state === 'recording') rec.current.stop();
    };
  }, []);

  const stop = () => {
    clearInterval(timer.current);
    cleanupMeter();
    if (rec.current?.state === 'recording') rec.current.stop();
  };

  const startMeter = (stream: MediaStream) => {
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      audioCtx.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!mounted.current || rec.current?.state !== 'recording') return;
        analyser.getByteFrequencyData(buf);
        setLevels(BARS.map((i) => Math.max(18, Math.min(100, Math.round((buf[i * 2] ?? 0) / 2.2) + 18))));
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    } catch {
      // 浏览器不支持实时频谱时保留静态刻度条
    }
  };

  const start = async () => {
    if (!type) return toast('这个浏览器不能录音，请先保存录音后手写故事', 'err');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return toast('没拿到麦克风权限，请在浏览器设置里允许录音', 'err');
    }
    if (!mounted.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const chunks: Blob[] = [];
    const r = type[0] ? new MediaRecorder(stream, { mimeType: type[0] }) : new MediaRecorder(stream);
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      cleanupMeter();
      if (!mounted.current) return;
      const dur = Math.max(1, elapsedRef.current);
      setSeconds(null);
      const blob = new Blob(chunks, { type: r.mimeType || type[0] });
      if (blob.size) onDone(blob, r.mimeType.includes('mp4') ? 'm4a' : type[1], dur);
    };
    rec.current = r;
    elapsedRef.current = 0;
    r.start(500);
    setSeconds(0);
    startMeter(stream);
    timer.current = window.setInterval(
      () =>
        setSeconds((s) => {
          const n = (s ?? 0) + 1;
          elapsedRef.current = n;
          if (n >= STORY_MAX_SECONDS) stop();
          return n;
        }),
      1000,
    );
  };

  const recording = seconds !== null;
  const sec = seconds ?? 0;
  const remain = Math.max(0, STORY_MAX_SECONDS - sec);
  const mm = Math.floor(sec / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return (
    <div className="album-story-rec-box">
      <button
        type="button"
        className={`album-story-rec-btn${recording ? ' on' : ''}`}
        onClick={recording ? stop : start}
        disabled={busy}
        aria-label={recording ? '讲完了' : '开始讲'}
      >
        {recording ? <Square size={26} fill="currentColor" /> : <Mic size={30} />}
      </button>
      {recording && (
        <>
          <div className="album-story-wave" aria-hidden>
            {levels.map((lv, idx) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定 9 根音量柱
              <i key={idx} style={{ height: `${lv}%` }} />
            ))}
          </div>
          <div className="album-story-progress" aria-hidden>
            <b style={{ width: `${Math.min(100, (sec / STORY_MAX_SECONDS) * 100)}%` }} />
          </div>
        </>
      )}
      <b>{busy ? '正在保存录音…' : recording ? `正在录音 ${mm}:${ss} / 01:00` : '点一下麦克风，开始讲'}</b>
      <small>
        {recording
          ? remain <= 15
            ? `还剩 ${remain} 秒，讲完随时点按钮结束`
            : `讲完了再点一下即可试听，每段最长 ${STORY_MAX_SECONDS} 秒`
          : '录完先试听，满意再保存；不满意可随时重录'}
      </small>
    </div>
  );
}

export type Story = {
  id: number;
  narrator: string;
  text: string;
  mine: boolean;
  confirmed: boolean;
  allow_publish: boolean;
};

export function StoryAudio({ source, local }: { source: string; local?: boolean }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const loadAudio = async () => {
    setBusy(true);
    setError('');
    if (url) {
      URL.revokeObjectURL(url);
      setUrl('');
    }
    try {
      const res = await fetch(source, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
      if (!res.ok) throw new Error('这段录音暂时无法播放');
      setUrl(URL.createObjectURL(await res.blob()));
    } catch {
      setError('原声加载失败，可能已撤回授权或网络波动。');
    } finally {
      setBusy(false);
    }
  };

  if ((local || url) && !error) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: confirmed recordings have a readable transcript beside the player
      <audio
        controls
        preload="metadata"
        src={local ? source : url}
        aria-label="照片故事原声"
        onError={() => {
          if (!local) setError('音频播放中断，请点此重试。');
        }}
      />
    );
  }
  return (
    <div className="album-story-audio-state">
      {error && <p role="alert">{error}</p>}
      <Button kind="ghost" loading={busy} onClick={() => void loadAudio()}>
        {error ? <RotateCcw size={16} /> : <Play size={16} />}
        {error ? '点此重试' : '加载原声'}
      </Button>
    </div>
  );
}

export interface StoryHints {
  year?: number | string | null;
  place?: string;
  people?: string;
}

function StoryEditor({
  story,
  path,
  hints,
  onDone,
}: {
  story: Story;
  path: string;
  hints?: StoryHints;
  onDone: () => void;
}) {
  const [text, setText] = useState(story.text);
  const [allowPublish, setAllowPublish] = useState(story.allow_publish);
  const [busy, setBusy] = useState('');
  const [confirmRetranscribe, setConfirmRetranscribe] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const toast = useToast();

  useEffect(() => {
    if (busy !== 'transcribe') {
      setElapsed(0);
      return;
    }
    const id = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const runTranscribe = async () => {
    setConfirmRetranscribe(false);
    setBusy('transcribe');
    try {
      const result = await api<{ text: string }>(`${path}/transcribe`, {
        method: 'POST',
        signal: AbortSignal.timeout(85_000),
      });
      setText(result.text);
      toast('转写完成，请核对人名与年份');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const quickChips = [
    hints?.year ? `${hints.year}年` : '',
    hints?.place ? `在${hints.place}` : '',
    hints?.people ? `${hints.people}` : '',
  ].filter(Boolean);

  return (
    <div className="album-book-box album-book-form">
      <StoryAudio source={`${path}/audio`} />
      {confirmRetranscribe ? (
        <div className="album-story-inline-confirm" role="alert">
          <small>重新 AI 转写会覆盖当前已编辑的故事文字，确定继续吗？</small>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setConfirmRetranscribe(false)}>
              保留现有文字
            </Button>
            <Button onClick={() => void runTranscribe()}>确认重新转写</Button>
          </div>
        </div>
      ) : (
        <Button
          kind="ghost"
          disabled={!!busy}
          loading={busy === 'transcribe'}
          onClick={() => {
            if (text.trim()) setConfirmRetranscribe(true);
            else void runTranscribe();
          }}
        >
          <Sparkles size={17} /> {busy === 'transcribe' ? `正在转写（${elapsed}s）…` : 'AI 语音转写'}
        </Button>
      )}
      {busy === 'transcribe' && (
        <p className="album-story-asr-wait" role="status">
          社区本地算力正在识别口音与语句（已用 {elapsed} 秒），较长录音约需 10～30 秒，请稍候…
        </p>
      )}
      <form
        className="album-book-box album-book-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy('save');
          try {
            await api(path, { method: 'PUT', json: { text, allow_publish: allowPublish } });
            toast('照片故事已校对并保存');
            onDone();
          } catch (e) {
            toast((e as Error).message, 'err');
          } finally {
            setBusy('');
          }
        }}
      >
        <label>
          故事文字（请核对人名、年份与地名）
          <textarea
            rows={5}
            maxLength={3000}
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="转写后可顺手改准人名、年份和老地名，也可以直接手写故事。"
          />
        </label>
        {quickChips.length > 0 && (
          <div className="album-story-chips">
            <small>点一下补入照片信息：</small>
            {quickChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${chip}`)}
              >
                + {chip}
              </button>
            ))}
          </div>
        )}
        <label className="album-book-check album-story-consent">
          <input type="checkbox" checked={allowPublish} onChange={(e) => setAllowPublish(e.target.checked)} />
          <span>
            <strong>允许对外分享原声与故事</strong>
            <small>默认仅相册内家人可见；勾选后相册创建者生成 7 天外链时可附带原声，随时取消勾选立即断流。</small>
          </span>
        </label>
        <Button type="submit" loading={busy === 'save'} disabled={!!busy || !text.trim()}>
          确认并公开给相册家人
        </Button>
      </form>
    </div>
  );
}

export default function PhotoStories({ book, photo, hints }: { book: number; photo: number; hints?: StoryHints }) {
  const path = `/api/album/collections/${book}/photos/${photo}/stories`;
  const [items, reload, error] = useLoad(() => api<Story[]>(path), [path]);
  const [recording, setRecording] = useState(false);
  const [rehearsal, setRehearsal] = useState<{ audio: Blob; ext: string; duration: number } | null>(null);
  const [objectUrl, setObjectUrl] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Story | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const me = items?.find((item) => item.mine);
  useEffect(() => {
    if (!rehearsal) {
      setObjectUrl('');
      return;
    }
    const url = URL.createObjectURL(rehearsal.audio);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [rehearsal]);
  const submit = async () => {
    if (!rehearsal) return;
    setSaving(true);
    try {
      const data = new FormData();
      data.append('file', rehearsal.audio, `story.${rehearsal.ext}`);
      const story = await api<Story>(path, { method: 'POST', body: data, signal: AbortSignal.timeout(45_000) });
      setRecording(false);
      setRehearsal(null);
      setEditing(story.id);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="album-story-set">
      <div className="album-book-heading">
        <span className="album-book-icon">
          <Mic size={20} />
        </span>
        <h2>照片故事</h2>
      </div>
      {error && <ErrorState message={error} onRetry={reload} />}
      {!items && !error && <Spinner />}
      {items && !items.length && <p className="album-sheet-p">留下这张照片背后的声音，让家人听见那天的故事。</p>}
      {items && !me && (
        <Button kind="ghost" onClick={() => setRecording(true)}>
          <Mic size={18} /> 讲讲这张照片（60 秒内）
        </Button>
      )}
      {items?.map((item) => {
        const itemPath = `${path}/${item.id}`;
        return (
          <article className="album-story-card" key={item.id}>
            <div className="album-story-card-head">
              <strong>{item.narrator}的故事</strong>
              {item.mine && !item.confirmed && <span className="album-story-pill draft">待校对确认</span>}
              {item.confirmed && item.allow_publish && <span className="album-story-pill ok">允许外链带原声</span>}
            </div>
            {item.id === editing || (item.mine && !item.confirmed) ? (
              <StoryEditor
                story={item}
                path={itemPath}
                hints={hints}
                onDone={() => {
                  setEditing(null);
                  reload();
                }}
              />
            ) : (
              <>
                <p>{item.text}</p>
                <StoryAudio source={`${itemPath}/audio`} />
                {item.mine && (
                  <Button kind="ghost" onClick={() => setEditing(item.id)}>
                    <PencilLine size={17} /> 校对文字或改分享权限
                  </Button>
                )}
              </>
            )}
            {item.mine && (
              <Button kind="ghost" onClick={() => setDeleting(item)}>
                <Trash2 size={16} /> 删除故事
              </Button>
            )}
          </article>
        );
      })}
      {deleting && (
        <Sheet title="删除这段录音和故事？" busy={deletingBusy} onClose={() => setDeleting(null)}>
          <div className="album-book-box album-book-form">
            <p className="album-sheet-p">删除后相册内不再显示，已生成的对外分享链接也将立即停止播放这段原声。</p>
            <div className="album-row">
              <Button kind="ghost" disabled={deletingBusy} onClick={() => setDeleting(null)}>
                先保留
              </Button>
              <Button
                kind="danger"
                loading={deletingBusy}
                onClick={async () => {
                  setDeletingBusy(true);
                  try {
                    await api(`${path}/${deleting.id}`, { method: 'DELETE' });
                    setEditing(null);
                    setDeleting(null);
                    toast('故事与原声已删除');
                    reload();
                  } catch (e) {
                    toast((e as Error).message, 'err');
                  } finally {
                    setDeletingBusy(false);
                  }
                }}
              >
                确认删除
              </Button>
            </div>
          </div>
        </Sheet>
      )}
      {recording && (
        <Sheet
          title="讲讲这张照片"
          busy={saving}
          onClose={() => {
            setRecording(false);
            setRehearsal(null);
          }}
        >
          <div className="album-book-box album-book-form album-story-rec">
            <p className="album-sheet-p">可以说说照片里是谁、在哪儿拍的，或那天发生了什么。每段最长 60 秒。</p>
            {rehearsal ? (
              <div className="album-story-rehearsal">
                <strong>试听刚录好的原声（约 {rehearsal.duration} 秒）</strong>
                {objectUrl && <StoryAudio source={objectUrl} local />}
                <div className="album-row">
                  <Button kind="ghost" disabled={saving} onClick={() => setRehearsal(null)}>
                    重新录制
                  </Button>
                  <Button loading={saving} onClick={submit}>
                    使用这段录音
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <StoryRecorder
                  busy={saving}
                  onDone={(audio, ext, duration) => setRehearsal({ audio, ext, duration })}
                />
                <label className="album-story-upload-alt">
                  <span>或从手机选一段录好的语音（mp3 / m4a / wav / webm）</span>
                  <input
                    type="file"
                    accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/webm,audio/ogg"
                    aria-label="选择录音文件"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      const ext = f.name.split('.').pop()?.toLowerCase() || 'mp3';
                      setRehearsal({ audio: f, ext, duration: Math.max(1, Math.round(f.size / 8000)) });
                    }}
                  />
                </label>
              </>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
