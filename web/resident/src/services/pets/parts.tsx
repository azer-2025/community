import { Emoji } from '../../components';
import type { Species } from './api';

export function PetAvatar({ species, src, large }: { species: Species; src: string | null; large?: boolean }) {
  // 没照片时放一个彩色 emoji：猫、狗、别的宠物用爪印
  const e = species === 'cat' ? '🐱' : species === 'dog' ? '🐶' : '🐾';
  return (
    <span className={`pt-av${large ? ' lg' : ''}`}>
      {src ? <img src={src} alt="" /> : <Emoji e={e} size={large ? 48 : 30} />}
    </span>
  );
}
