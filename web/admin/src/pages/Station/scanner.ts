// 用手机摄像头扫运单条码：浏览器自带的 BarcodeDetector（安卓 Chrome 等支持）。
// 不支持的浏览器、或页面不是 https 打开的（摄像头要安全连接），就不显示「扫码」按钮，改用扫码枪或手输。

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}
type DetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

const Detector = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;

/** 运单上是一维码（Code 128 为主），取件码贴纸常见二维码；这里只扫运单 */
const FORMATS = ['code_128', 'code_39', 'code_93', 'codabar', 'ean_13', 'itf'];

export const canScan = Boolean(Detector) && window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia);

/** 打开后置摄像头，每 250ms 识别一次，认出来就停；识别出错也停下并交给 onError。返回停止函数。 */
export async function startScan(
  video: HTMLVideoElement,
  onCode: (code: string) => void,
  onError: (e: Error) => void,
): Promise<() => void> {
  if (!Detector) throw new Error('这个浏览器不支持扫码');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  await video.play();
  const detector = new Detector({ formats: FORMATS });
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  const tick = async () => {
    if (stopped) return;
    let found: DetectedBarcode[];
    try {
      found = await detector.detect(video);
    } catch (e) {
      stop();
      onError(e as Error);
      return;
    }
    if (stopped) return;
    if (found[0]?.rawValue) {
      stop();
      onCode(found[0].rawValue);
      return;
    }
    setTimeout(tick, 250);
  };
  tick();
  return stop;
}
