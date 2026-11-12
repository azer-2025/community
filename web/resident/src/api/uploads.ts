/**
 * 居民端核心上传（A3-20、A3-21，D-129，docs/resident-api.md「上传」）：报修、对话发图的照片。
 * 两步：申请直传表单 → 浏览器直传对象存储（XHR，为了拿到进度）→ 确认。确认后中台压成大图、缩略图，
 * 返回只给本人的临时链接；业务接口（报修）只收 file_id。相册、社区等服务用自己的上传接口。
 */
import { ApiError, api } from './client';

export interface UploadedPhoto {
  /** file_id：报修时带上它 */
  id: number;
  thumb: string;
  url: string;
  width: number;
  height: number;
}

interface UploadForm {
  file_id: number;
  upload: { url: string; fields: Record<string, string> };
  max_size: number;
}

export async function uploadPhoto(
  photo: Blob,
  onProgress: (percent: number) => void,
  service = 'tickets',
): Promise<UploadedPhoto> {
  const form = await api<UploadForm>('/api/resident/uploads', {
    method: 'POST',
    json: { service, filename: 'photo.jpg', content_type: photo.type, size: photo.size },
  });
  await new Promise<void>((resolve, reject) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.upload.fields)) body.append(k, v);
    body.append('file', photo, 'photo.jpg');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.upload.url);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, '照片没传上去，点一下重传')));
    xhr.onerror = () => reject(new ApiError(0, '网络断了，点一下重传'));
    xhr.ontimeout = () => reject(new ApiError(0, '网太慢没传完，点一下重传'));
    xhr.send(body);
  });
  return api<UploadedPhoto>(`/api/resident/uploads/${form.file_id}/complete`, { method: 'POST' });
}
