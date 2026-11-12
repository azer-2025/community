import { useEffect, useRef, useState } from 'react';

/** 录一段语音（MediaRecorder）。微信和安卓多是 webm，苹果是 mp4；文件名后缀照实给，后端按后缀交给语音识别。 */
export function useRecorder(maxSeconds = 120) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<number>(0);
  const done = useRef<(r: { blob: Blob; filename: string } | null) => void>(() => {});

  const stopTracks = () => {
    for (const t of rec.current?.stream.getTracks() ?? []) t.stop();
  };
  useEffect(
    () => () => {
      clearInterval(timer.current);
      for (const t of rec.current?.stream.getTracks() ?? []) t.stop();
    },
    [],
  );

  const supported = typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices;

  /** 开始录；返回的 Promise 在 stop() 后给出录音（取消则是 null）。 */
  async function start(): Promise<{ blob: Blob; filename: string } | null> {
    if (!supported) throw new Error('这个浏览器不支持录音，请打字回答');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('没拿到麦克风权限，请在设置里允许，或者打字回答');
    }
    const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const result = new Promise<{ blob: Blob; filename: string } | null>((resolve) => {
      done.current = resolve;
      r.onstop = () => {
        const mime = r.mimeType || type || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        resolve(chunks.length ? { blob: new Blob(chunks, { type: mime }), filename: `voice.${ext}` } : null);
      };
    });
    rec.current = r;
    r.start();
    setSeconds(0);
    setRecording(true);
    timer.current = window.setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= maxSeconds) stop();
        return s + 1;
      });
    }, 1000);
    return result;
  }

  function stop() {
    clearInterval(timer.current);
    setRecording(false);
    if (rec.current?.state === 'recording') rec.current.stop();
    stopTracks();
  }

  function cancel() {
    const r = rec.current;
    if (r) r.onstop = () => done.current(null);
    stop();
  }

  return { supported, recording, seconds, start, stop, cancel };
}
