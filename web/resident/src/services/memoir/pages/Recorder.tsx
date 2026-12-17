import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../../components';

const TYPES: [string, string][] = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/webm', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg;codecs=opus', 'ogg'],
];
const MAX_SECONDS = 300;

export function Recorder({
  busy,
  disabled,
  onActive,
  onDone,
}: {
  busy: boolean;
  disabled: boolean;
  onActive: (active: boolean) => void;
  onDone: (audio: Blob, ext: string) => void;
}) {
  const toast = useToast();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [waiting, setWaiting] = useState(false);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef(0);
  const active = useRef(false);

  const stop = () => {
    clearInterval(timer.current);
    if (rec.current?.state === 'recording') rec.current.stop();
  };

  useEffect(
    () => () => {
      // 离开本章时收回麦克风；不要把未确认的录音送去转写。
      active.current = false;
      clearInterval(timer.current);
      const recorder = rec.current;
      if (!recorder) return;
      recorder.onstop = null;
      if (recorder.state === 'recording') recorder.stop();
      for (const track of recorder.stream.getTracks()) track.stop();
    },
    [],
  );

  const start = async () => {
    if (active.current || busy || disabled) return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return toast('当前页面不能录音，请使用 HTTPS 或打字记录', 'err');
    }
    const [mime, ext] = TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? ['', 'webm'];
    active.current = true;
    setWaiting(true);
    onActive(true);
    let stream: MediaStream | undefined;
    const finish = () => {
      clearInterval(timer.current);
      for (const t of stream?.getTracks() ?? []) t.stop();
      if (!active.current) return false;
      active.current = false;
      rec.current = null;
      onActive(false);
      setWaiting(false);
      setSeconds(null);
      return true;
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) return void finish();
      const chunks: Blob[] = [];
      const r = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      rec.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      r.onerror = () => {
        if (finish()) toast('录音中断，请重试或打字记录', 'err');
      };
      r.onstop = () => {
        if (!finish()) return;
        const blob = new Blob(chunks, { type: r.mimeType || mime });
        if (blob.size) onDone(blob, r.mimeType.includes('mp4') ? 'm4a' : ext);
        else toast('没录到声音，请再试一次', 'err');
      };
      r.start(1000);
      setWaiting(false);
      setSeconds(0);
      const started = Date.now();
      timer.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000);
        setSeconds(elapsed);
        if (elapsed >= MAX_SECONDS) stop();
      }, 1000);
    } catch {
      if (finish()) toast('无法开启麦克风，请检查权限或打字记录', 'err');
    }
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
        disabled={waiting || busy || (!recording && disabled)}
        aria-label={recording ? '讲完了' : '开始讲'}
      >
        {recording ? <Square size={24} fill="currentColor" /> : <Mic size={32} />}
      </button>
      <b>
        {busy ? '正在转成文字…' : waiting ? '等待麦克风授权…' : recording ? `正在听 ${mm}:${ss}` : '点一下，开始讲'}
      </b>
      <small>{recording ? '讲完再点一下，最长 5 分钟' : '每段最多 5 分钟，转写后只保留文字'}</small>
    </div>
  );
}
