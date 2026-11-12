import { Cat, Dog, PawPrint } from 'lucide-react';
import type { Species } from './api';

export function PetAvatar({ species, src, large }: { species: Species; src: string | null; large?: boolean }) {
  const Icon = species === 'cat' ? Cat : species === 'dog' ? Dog : PawPrint;
  return (
    <span className={`pt-av${large ? ' lg' : ''}`}>
      {src ? <img src={src} alt="" /> : <Icon size={large ? 40 : 28} strokeWidth={1.6} />}
    </span>
  );
}
