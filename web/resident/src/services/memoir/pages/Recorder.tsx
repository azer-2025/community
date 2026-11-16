import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../../components';

const TYPES: [string, string][] = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/webm', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg;codecs=opus', 'ogg'],
];
const MAX_SECONDS = 300; // 一段最多 5 分钟，再长分几段讲

function pickType(): [string, string] | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? ['', 'webm'];
}

/**
 * 录一段口述：点一下开始，讲完再点一下，交给 onDone（录音 Blob 和扩展名）。
 * 浏览器不支持录音（老版本微信、没给麦克风权限）时提示改用打字。
 */
export function Recorder({ busy, onDone }: { busy: boolean; onDone: (audio: Blob, ext: string) => void }) {
  const toast = useToast();
  const [seconds, setSeconds] = useState<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef(0);
  const type = pickType();

  useEffect(
    () => () => {
      clearInterval(timer.current);
      if (rec.current?.state === 'recording') rec.current.stop();
    },
    [],
  );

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
    const chunks: Blob[] = [];
    const r = type[0] ? new MediaRecorder(stream, { mimeType: type[0] }) : new MediaRecorder(stream);
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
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
          if (n >= MAX_SECONDS) stop();
          return n;
        }),
      1000,
    );
  };

  const recording = seconds !== null;
  const mm = Math.floor((seconds ?? 0) / 60);
  const ss = String((seconds ?? 0) % 60).padStart(2, '0');
  return (
    <div className="mm-rec">
      <button
        type="button"
        className={`mm-rec-btn${recording ? ' on' : ''}`}
        onClick={recording ? stop : start}
        disabled={busy}
        aria-label={recording ? '讲完了' : '开始讲'}
      >
        {recording ? <Square size={26} fill="currentColor" /> : <Mic size={30} />}
      </button>
      <b>{busy ? '正在转成文字…' : recording ? `正在听 ${mm}:${ss}` : '点一下，开始讲'}</b>
      <small>{recording ? '讲完了再点一下，一段最多 5 分钟' : '想到哪讲到哪，讲完 AI 帮你整理成文'}</small>
    </div>
  );
}
