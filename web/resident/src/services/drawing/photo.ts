/**
 * 居民选的照片 → 上传前在手机上处理：缩到长边 2048 像素、转成 JPEG。
 * 手机原图常有 5～10 MB，缩小后一般几百 KB，上传快、不容易超时；万相出图短边 1536 像素，2048 足够。
 * 万相人像风格重绘要求宽高至少 256 像素、长边不超过短边 2 倍，这里先查，不合格的不上传（上传了也是白排队）。
 */

const LONG_SIDE = 2048;
const MIN_SIDE = 256;
const MAX_RATIO = 2;

export interface Photo {
  blob: Blob;
  /** 本地预览地址，不用了要 URL.revokeObjectURL */
  url: string;
}

function load(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('这张照片打不开，请换一张'));
    };
    img.src = url;
  });
}

export async function preparePhoto(file: File): Promise<Photo> {
  if (!file.type.startsWith('image/')) throw new Error('请选一张照片');
  const img = await load(file); // 浏览器按照片里的拍摄方向摆正，宽高是摆正后的
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (Math.min(w, h) < MIN_SIDE) throw new Error('照片太小了，请换一张清楚一点的');
  if (Math.max(w, h) > Math.min(w, h) * MAX_RATIO) throw new Error('照片太长了，请换一张接近方形的，或先裁一下');
  const scale = Math.min(1, LONG_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('手机暂时处理不了这张照片，请换一张');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('手机暂时处理不了这张照片，请换一张');
  return { blob, url: URL.createObjectURL(blob) };
}
