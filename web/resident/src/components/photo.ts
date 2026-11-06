/**
 * 上传前在手机上处理照片：按拍摄方向摆正、缩到长边不超过 longSide、转成 JPEG。
 * 手机原图常有 5～10 MB，缩小后一般几百 KB，上传快、不容易超时。各服务的特殊要求（如万相的宽高比）在 check 里查。
 */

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

export async function shrinkPhoto(
  file: File,
  { longSide = 2048, check }: { longSide?: number; check?: (w: number, h: number) => void } = {},
): Promise<Photo> {
  if (!file.type.startsWith('image/')) throw new Error('请选一张照片');
  const img = await load(file); // 浏览器按照片里的拍摄方向摆正，宽高是摆正后的
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  check?.(w, h);
  const scale = Math.min(1, longSide / Math.max(w, h));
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
