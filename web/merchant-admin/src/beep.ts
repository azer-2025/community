let ctx: AudioContext | null = null;

/** 告警提示音：三声短促的高音。浏览器要求用户先和页面交互过一次才能出声。 */
export function beep() {
  ctx ??= new AudioContext();
  const now = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = i % 2 ? 880 : 1175;
    gain.gain.setValueAtTime(0.0001, now + i * 0.28);
    gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.28 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.28 + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + i * 0.28);
    osc.stop(now + i * 0.28 + 0.24);
  }
}
