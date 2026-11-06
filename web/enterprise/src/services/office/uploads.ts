import { useSyncExternalStore } from 'react';
import { finishUpload, type Meeting, type UploadPlan, uploadPlan } from './api';

/**
 * 正在上传的录音（A2-60）：按片并行直传到对象存储，传完通知中台。放在页面外面：切到别的菜单再回来，
 * 上传不断、进度还在；关掉或刷新页面就停了，回来「继续上传」重新选同一个文件，已传的片跳过。
 */
export interface Progress {
  sent: number;
  total: number;
  error: string;
}

const state = new Map<number, Progress>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<number, Progress> = new Map();

function emit() {
  snapshot = new Map(state);
  for (const fn of listeners) fn();
}

export function useUploads() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => snapshot,
  );
}

const TRIES = 3;

function putPart(url: string, blob: Blob, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`分片上传失败（${xhr.status}）`));
    xhr.onerror = () => reject(new Error('网络断了，录音没传完'));
    xhr.send(blob);
  });
}

/** 上传一个会议的录音，传完返回中台更新后的会议；失败时进度里记下原因再抛出。 */
export async function upload(id: number, file: File, plan: UploadPlan, parallel: number): Promise<Meeting> {
  const size = plan.part_size;
  const partBytes = (n: number) => Math.min(size, file.size - (n - 1) * size);
  let sent = plan.done.reduce((s, n) => s + partBytes(n), 0);
  const live = new Map<number, number>();
  const report = () => {
    state.set(id, { sent: sent + [...live.values()].reduce((a, b) => a + b, 0), total: file.size, error: '' });
    emit();
  };
  report();
  let links = plan.links;
  const todo = Object.keys(links)
    .map(Number)
    .sort((a, b) => a - b);
  const worker = async () => {
    for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
      for (let attempt = 1; ; attempt++) {
        try {
          const start = (n - 1) * size;
          await putPart(links[n], file.slice(start, start + partBytes(n)), (loaded) => {
            live.set(n as number, loaded);
            report();
          });
          live.delete(n);
          sent += partBytes(n);
          report();
          break;
        } catch (e) {
          live.delete(n);
          if (attempt >= TRIES) throw e;
          links = (await uploadPlan(id)).links; // 链接过期或断网后重连：重新要链接再传
        }
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: parallel }, worker));
    const meeting = await finishUpload(id);
    state.delete(id);
    emit();
    return meeting;
  } catch (e) {
    state.set(id, { sent, total: file.size, error: (e as Error).message });
    emit();
    throw e;
  }
}

/** 传完的比例 0～100 */
export const percent = (p: Progress) => Math.min(100, Math.round((p.sent / p.total) * 100));
