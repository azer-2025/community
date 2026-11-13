import { useCallback, useRef, useState } from 'react';

/**
 * 说话（D-225）：用手机浏览器的 MediaRecorder 录一段，交给中台转文字（百炼 paraformer）；
 * 语音对话时 AI 店长的答复用手机自带的语音念出来（speechSynthesis，不上传、不花钱）。
 * 浏览器不让录音（没给麦克风权限、不是 https）时 start() 抛出原因，页面照实说。
 */

/** 浏览器支持哪种录音格式就用哪种：安卓、电脑是 webm，iPhone 是 mp4 */
function pickType(): { mime: string; ext: string } {
  const all = [
    { mime: 'audio/webm;codecs=opus', ext: '.webm' },
    { mime: 'audio/webm', ext: '.webm' },
    { mime: 'audio/mp4', ext: '.m4a' },
    { mime: 'audio/ogg;codecs=opus', ext: '.ogg' },
  ];
  return all.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t.mime)) ?? all[0];
}

export type RecState = 'idle' | 'rec';

export function useRecorder() {
  const [state, setState] = useState<RecState>('idle');
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; ext: string; stream: MediaStream } | null>(null);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('这个浏览器不能录音，请打字');
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('没拿到麦克风权限，请在浏览器设置里允许，或者打字');
    }
    const { mime, ext } = pickType();
    const r = new MediaRecorder(stream, MediaRecorder.isTypeSupported(mime) ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    r.start();
    rec.current = { r, chunks, ext, stream };
    setState('rec');
  }, []);

  /** 停下来，返回录好的一段（没在录时返回 null） */
  const stop = useCallback(
    () =>
      new Promise<{ audio: Blob; name: string } | null>((done) => {
        const cur = rec.current;
        rec.current = null;
        setState('idle');
        if (!cur) return done(null);
        cur.r.onstop = () => {
          for (const t of cur.stream.getTracks()) t.stop();
          done({ audio: new Blob(cur.chunks, { type: cur.r.mimeType }), name: `voice${cur.ext}` });
        };
        cur.r.stop();
      }),
    [],
  );

  return { state, start, stop };
}

/** 把答复念出来：去掉 **加粗** 记号；没有朗读功能的浏览器什么也不做 */
export function readAloud(text: string) {
  if (typeof speechSynthesis === 'undefined') return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replaceAll('**', ''));
  u.lang = 'zh-CN';
  speechSynthesis.speak(u);
}
