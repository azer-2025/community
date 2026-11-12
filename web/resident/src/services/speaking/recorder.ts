/**
 * 按住说话（D-135）：MediaRecorder 录音，松手后在手机上解码、混成单声道、重采样到 16 kHz，编成 WAV。
 * 浏览器录出来的是 WebM / MP4，对象存储只收 WAV、MP3、M4A（storage/kinds.py），转成 WAV 不用改公共的白名单。
 */

const RATE = 16_000;

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private timer = 0;
  startedAt = 0;

  /** 开始录；maxSeconds 到了自动停（onAutoStop 里拿结果）。没给麦克风权限抛出给人看的错。 */
  async start(maxSeconds: number, onAutoStop: () => void) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw new Error('这个浏览器不能录音，可以打字说');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('没有麦克风权限，请允许使用麦克风，或者打字说');
    }
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start();
    this.startedAt = Date.now();
    this.timer = window.setTimeout(onAutoStop, maxSeconds * 1000);
  }

  /** 停下，返回 16 kHz 单声道 WAV；录得太短返回 null。 */
  async stop(): Promise<Blob | null> {
    window.clearTimeout(this.timer);
    const rec = this.rec;
    if (!rec) return null;
    const done = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });
    if (rec.state !== 'inactive') rec.stop();
    await done;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.rec = null;
    if (Date.now() - this.startedAt < 600) return null;
    const raw = new Blob(this.chunks, { type: rec.mimeType });
    return toWav(raw);
  }

  cancel() {
    window.clearTimeout(this.timer);
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.rec = null;
  }
}

async function toWav(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('录音没处理好，再说一次吧');
  } finally {
    ctx.close();
  }
  const length = Math.ceil(decoded.duration * RATE);
  const offline = new OfflineAudioContext(1, length, RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const mono = (await offline.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + mono.length * 2));
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  out.setUint32(4, 36 + mono.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, RATE, true);
  out.setUint32(28, RATE * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, mono.length * 2, true);
  for (let i = 0; i < mono.length; i++) {
    const v = Math.max(-1, Math.min(1, mono[i]));
    out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([out], { type: 'audio/wav' });
}
