/**
 * 绘画的照片：缩到长边 2048 像素（万相出图短边 1536 像素，2048 足够）。
 * 万相人像风格重绘要求宽高至少 256 像素、长边不超过短边 2 倍，这里先查，不合格的不上传（上传了也是白排队）。
 */
import { type Photo, shrinkPhoto } from '../../components';

const MIN_SIDE = 256;
const MAX_RATIO = 2;

export type { Photo };

export function preparePhoto(file: File): Promise<Photo> {
  return shrinkPhoto(file, {
    check: (w, h) => {
      if (Math.min(w, h) < MIN_SIDE) throw new Error('照片太小了，请换一张清楚一点的');
      if (Math.max(w, h) > Math.min(w, h) * MAX_RATIO) throw new Error('照片太长了，请换一张接近方形的，或先裁一下');
    },
  });
}
