import { useSyncExternalStore } from 'react';
import { ApiError } from '../../api/client';
import { type Space, uploadPhoto } from './api';

/**
 * 上传队列：放在页面外面，离开上传页也接着传（原型「可以先离开这个页面」）。同时传 3 张。
 * 一批传完（没有等着的、正在传的）且传好了至少一张，version 加 1，相册首页据此刷新时间线和空间。
 */

export type Status = 'wait' | 'up' | 'ok' | 'fail' | 'skip';

export interface Item {
  key: number;
  file: File;
  status: Status;
  percent: number;
  /** 传好后的缩略图；传之前不预览原图，50 张大图一起解码老手机吃不消 */
  thumb?: string;
  /** 没传上的原因（给居民看） */
  message?: string;
  /** 网络断了这类，可以重传；格式不对、空间满了重传也没用 */
  retryable?: boolean;
  /** 照片里没有拍摄时间 */
  noTime?: boolean;
}

interface State {
  items: Item[];
  version: number;
  space?: Space;
}

const PARALLEL = 3;
let state: State = { items: [], version: 0 };
let seq = 0;
let fresh = 0; // 这一批里新传好、首页还没刷新的张数
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
}

function update(key: number, patch: Partial<Item>) {
  set({ items: state.items.map((it) => (it.key === key ? { ...it, ...patch } : it)) });
}

function pump() {
  const running = state.items.filter((it) => it.status === 'up').length;
  const waiting = state.items.some((it) => it.status === 'wait');
  if (!running && !waiting && fresh) {
    fresh = 0;
    set({ version: state.version + 1 });
  }
  for (const it of state.items.filter((i) => i.status === 'wait').slice(0, PARALLEL - running)) start(it);
}

function start(it: Item) {
  update(it.key, { status: 'up', percent: 0, message: undefined });
  uploadPhoto(it.file, (percent) => update(it.key, { percent }))
    .then((photo) => {
      update(it.key, { status: 'ok', percent: 100, thumb: photo.thumb, noTime: !photo.taken_at });
      fresh += 1;
      set({ space: photo.space });
    })
    .catch((e: Error) => {
      const retryable = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      update(it.key, { status: 'fail', message: e.message, retryable });
    })
    .finally(pump);
}

export interface Limits {
  batch_max: number;
  photo_max_mb: number;
  types: string[];
}

/** 加进队列。超过一次的张数只取前面的；格式、大小不对的直接标跳过，不去申请。返回没加进来的张数。 */
export function addFiles(files: File[], limits: Limits) {
  const picked = files.slice(0, limits.batch_max);
  const items = picked.map((file): Item => {
    const base = { key: ++seq, file, percent: 0 };
    if (!limits.types.includes(file.type))
      return { ...base, status: 'skip', message: '不是 JPEG、PNG、WebP 照片，已跳过' };
    if (file.size > limits.photo_max_mb * 1024 * 1024)
      return { ...base, status: 'skip', message: `超过 ${limits.photo_max_mb} MB，已跳过` };
    return { ...base, status: 'wait' };
  });
  // 新选的一批替换掉已经结束的，没传完的留着
  set({ items: [...state.items.filter((it) => it.status === 'wait' || it.status === 'up'), ...items] });
  pump();
  return files.length - picked.length;
}

export function retry(key: number) {
  update(key, { status: 'wait', percent: 0, message: undefined });
  pump();
}

export function useQueue() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}
