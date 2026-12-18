import { SERVICES } from '../services';
import { preloadService } from '../shell/ServiceHost';

export const loadResidentPages = () => import('./ResidentPages');

export function prepareServiceRoute(to: string) {
  const dir = /^\/s\/([a-z0-9-]+)(?:\/|$)/.exec(to)?.[1];
  const service = SERVICES.find((entry) => entry.dir === dir);
  if (service) return preloadService(service);
  if (/^\/demo\/(account|elder|inbox)(?:\/|$)/.test(to)) return loadResidentPages();
}

export function reduceServiceMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
