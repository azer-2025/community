import { useEffect } from 'react';

// 居民端会保留导航栈下层的书架与目录。仅在服务端写入成功后刷新，返回时不再展示旧章节。
const changes = new EventTarget();
export function bookChanged(id: number) {
  changes.dispatchEvent(new CustomEvent('change', { detail: id }));
}

export function useBookChanges(reload: () => void, id?: number) {
  useEffect(() => {
    const refresh = (event: Event) => {
      if (id === undefined || (event as CustomEvent<number>).detail === id) reload();
    };
    changes.addEventListener('change', refresh);
    return () => changes.removeEventListener('change', refresh);
  }, [reload, id]);
}
