import { Mic, PencilLine, Play, Sparkles, Square, Trash2 } from 'lucide-react';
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

function pickAudioType(): [string, string] | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return AUDIO_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? ['', 'webm'];
}

function StoryRecorder({ busy, onDone }: { busy: boolean; onDone: (audio: Blob, ext: string) => void }) {
  const toast = useToast();
  const [seconds, setSeconds] = useState<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef(0);
  const mounted = useRef(false);
  const type = pickAudioType();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearInterval(timer.current);
      if (rec.current?.state === 'recording') rec.current.stop();
    };
  }, []);

  const stop = () => {
    clearInterval(timer.current);
    if (rec.current?.state === 'recording') rec.current.stop();
  };

  const start = async () => {
    if (!type) return toast('这个浏览器不能录音，请先打字记下来', 'err');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return toast('没拿到麦克风权限，请在设置里允许，或者先打字', 'err');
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
      if (!mounted.current) return;
      setSeconds(null);
      const blob = new Blob(chunks, { type: r.mimeType || type[0] });
      if (blob.size) onDone(blob, r.mimeType.includes('mp4') ? 'm4a' : type[1]);
    };
    rec.current = r;
    r.start(1000);
    setSeconds(0);
    timer.current = window.setInterval(
      () =>
        setSeconds((s) => {
          const n = (s ?? 0) + 1;
          if (n >= STORY_MAX_SECONDS) stop();
          return n;
        }),
      1000,
    );
  };

  const recording = seconds !== null;
  const mm = Math.floor((seconds ?? 0) / 60);
  const ss = String((seconds ?? 0) % 60).padStart(2, '0');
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
      <b>{busy ? '正在保存录音…' : recording ? `正在听 ${mm}:${ss}` : '点一下，开始讲'}</b>
      <small>{recording ? `讲完了再点一下，一段最多 ${STORY_MAX_SECONDS} 秒` : '讲完后可以试听和确认'}</small>
    </div>
  );
}

type Story = { id: number; narrator: string; text: string; mine: boolean; confirmed: boolean; allow_publish: boolean };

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
  if (local || url) {
    // biome-ignore lint/a11y/useMediaCaption: confirmed recordings have a readable transcript beside the player
    return <audio controls preload="metadata" src={local ? source : url} aria-label="照片故事原声" />;
  }
  return (
    <>
      <Button
        kind="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const res = await fetch(source, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
            if (!res.ok) throw new Error('这段录音暂时无法播放');
            setUrl(URL.createObjectURL(await res.blob()));
          } catch {
            setError('这段录音暂时无法播放，请重试。');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Play size={16} /> 加载原声
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function StoryEditor({ story, path, onDone }: { story: Story; path: string; onDone: () => void }) {
  const [text, setText] = useState(story.text);
  const [allowPublish, setAllowPublish] = useState(story.allow_publish);
  const [busy, setBusy] = useState('');
  const toast = useToast();
  const transcribe = async () => {
    if (text.trim() && !window.confirm('用新的转写结果替换当前文字？')) return;
    setBusy('transcribe');
    try {
      const result = await api<{ text: string }>(`${path}/transcribe`, {
        method: 'POST',
        signal: AbortSignal.timeout(85_000),
      });
      setText(result.text);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="album-book-box album-book-form">
      <StoryAudio source={`${path}/audio`} />
      <Button kind="ghost" disabled={!!busy} loading={busy === 'transcribe'} onClick={transcribe}>
        <Sparkles size={17} /> {busy === 'transcribe' ? '正在转写…' : 'AI 转写'}
      </Button>
      <form
        className="album-book-box album-book-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy('save');
          try {
            await api(path, { method: 'PUT', json: { text, allow_publish: allowPublish } });
            toast('照片故事已保存');
            onDone();
          } catch (e) {
            toast((e as Error).message, 'err');
          } finally {
            setBusy('');
          }
        }}
      >
        <label>
          故事文字
          <textarea
            rows={5}
            maxLength={3000}
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="转写后确认人名、年份和细节，也可以直接手写故事。"
          />
        </label>
        <label className="album-book-check">
          <input type="checkbox" checked={allowPublish} onChange={(e) => setAllowPublish(e.target.checked)} />
          允许相册创建者在对外分享时带上这段原声和故事文字
        </label>
        <Button type="submit" loading={busy === 'save'} disabled={!!busy || !text.trim()}>
          确认故事
        </Button>
      </form>
    </div>
  );
}

export default function PhotoStories({ book, photo }: { book: number; photo: number }) {
  const path = `/api/album/collections/${book}/photos/${photo}/stories`;
  const [items, reload, error] = useLoad(() => api<Story[]>(path), [path]);
  const [recording, setRecording] = useState(false);
  const [rehearsal, setRehearsal] = useState<{ audio: Blob; ext: string } | null>(null);
  const [objectUrl, setObjectUrl] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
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
      {items && !items.length && <p className="album-sheet-p">留下这张照片背后的声音。</p>}
      {items && !me && (
        <Button kind="ghost" onClick={() => setRecording(true)}>
          <Mic size={18} /> 讲讲这张照片
        </Button>
      )}
      {items?.map((item) => {
        const itemPath = `${path}/${item.id}`;
        return (
          <article className="album-story-card" key={item.id}>
            <strong>{item.narrator}的故事</strong>
            {item.mine && !item.confirmed && <small>私人草稿</small>}
            {item.id === editing || (item.mine && !item.confirmed) ? (
              <StoryEditor
                story={item}
                path={itemPath}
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
                    <PencilLine size={17} /> 编辑故事
                  </Button>
                )}
              </>
            )}
            {item.mine && (
              <Button
                kind="ghost"
                onClick={async () => {
                  if (!window.confirm('删除这段录音和故事？分享中的原声也会失效。')) return;
                  try {
                    await api(itemPath, { method: 'DELETE' });
                    setEditing(null);
                    reload();
                  } catch (e) {
                    toast((e as Error).message, 'err');
                  }
                }}
              >
                <Trash2 size={16} /> 删除故事
              </Button>
            )}
          </article>
        );
      })}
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
            <p className="album-sheet-p">可以说说照片里是谁、在哪儿拍的，或那天发生了什么。每段最多 60 秒。</p>
            {rehearsal ? (
              <>
                {objectUrl && <StoryAudio source={objectUrl} local />}
                <Button kind="ghost" disabled={saving} onClick={() => setRehearsal(null)}>
                  重新录制
                </Button>
                <Button loading={saving} onClick={submit}>
                  保留这段录音
                </Button>
              </>
            ) : (
              <StoryRecorder busy={saving} onDone={(audio, ext) => setRehearsal({ audio, ext })} />
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
