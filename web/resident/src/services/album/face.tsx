import { UserRound } from 'lucide-react';
import type { Person } from './api';

/**
 * 人物头像：拿封面照片的缩略图，按脸的位置放大、居中，圆框里只露出脸（不另存人脸小图，删人脸数据时也就没有残留）。
 * 脸宽占圆框的 FACE_FILL，头发、下巴留一点边。
 */
const FACE_FILL = 0.62;

export function FaceAvatar({ person, size }: { person: Pick<Person, 'cover' | 'name'>; size: number }) {
  const c = person.cover;
  if (!c) {
    return (
      <span className="album-face empty" style={{ width: size, height: size }}>
        <UserRound size={size * 0.5} strokeWidth={1.6} />
      </span>
    );
  }
  const [x, y, w, h] = c.face;
  const width = (size * FACE_FILL) / w; // 整张照片要放多宽，脸才有这么宽
  const height = width / c.ratio;
  const left = size / 2 - (x + w / 2) * width;
  const top = size / 2 - (y + h / 2) * height;
  return (
    <span className="album-face" style={{ width: size, height: size }}>
      <img src={c.thumb} alt={person.name} style={{ width, height, left, top }} loading="lazy" decoding="async" />
    </span>
  );
}
