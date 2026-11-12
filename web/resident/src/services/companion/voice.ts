import { useCallback, useEffect, useRef, useState } from 'react';

/** 按住说话：浏览器录音（MediaRecorder），松手得到一段录音；到最长时间自动停。 */

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

function pickType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

export const canRecord = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickType() !== null;

export interface Clip {
  blob: Blob;
  seconds: number;
}

export function useRecorder(maxSeconds: number, onDone: (clip: Clip) => void, onError: (msg: string) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const wanted = useRef(false);

  const stop = useCallback(() => {
    wanted.current = false;
    window.clearInterval(timer.current);
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
  }, []);

  const start = useCallback(async () => {
    if (rec.current?.state === 'recording') return;
    wanted.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      wanted.current = false;
      onError('没能打开麦克风，请在浏览器设置里允许使用麦克风，或者打字说');
      return;
    }
    if (!wanted.current) {
      // 按一下就松手了：不录
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    const type = pickType() || undefined;
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      setRecording(false);
      const seconds = (Date.now() - started.current) / 1000;
      if (seconds < 0.8) {
        onError('说话时间太短了，按住按钮多说几句');
        return;
      }
      onDone({ blob: new Blob(chunks, { type: (r.mimeType || 'audio/webm').split(';')[0] }), seconds });
    };
    rec.current = r;
    started.current = Date.now();
    setElapsed(0);
    setRecording(true);
    r.start();
    timer.current = window.setInterval(() => {
      const s = (Date.now() - started.current) / 1000;
      setElapsed(Math.floor(s));
      if (s >= maxSeconds) stop();
    }, 250);
  }, [maxSeconds, onDone, onError, stop]);

  useEffect(() => stop, [stop]);
  return { recording, elapsed, start, stop };
}

/** 朗读（浏览器自带的 speechSynthesis）：慢一点、中文。再调一次先停掉上一段。 */
export function speak(text: string, onEnd?: () => void) {
  if (!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.85;
  const zh = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
  if (zh) u.voice = zh;
  if (onEnd) {
    u.onend = onEnd;
    u.onerror = onEnd;
  }
  window.speechSynthesis.speak(u);
  return true;
}

export function stopSpeaking() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
