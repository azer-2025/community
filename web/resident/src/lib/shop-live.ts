import { useEffect, useRef } from 'react';
import { ApiError, apiResponse } from '../api/client';

const PATH = '/api/resident/shops/events';
const RECONNECT_MS = 5_000;
const FALLBACK_MS = 30_000;

/**
 * 周边好店 / 社区商家的实时事件（docs/rules/shop.md「实时同步」）。
 * 正常用 SSE 推送；连不上或断开时每 30 秒重新拉一次，回到前台 / 重新联网时重新连接并同步。
 * onEvent 由页面传入，收到任意事件后重新请求自己有权看的数据。
 */
export function useShopLive(onEvent: () => void) {
  const callback = useRef(onEvent);
  callback.current = onEvent;

  useEffect(() => {
    let stopped = false;
    let controller: AbortController | undefined;
    let retry: number | undefined;
    let fallback: number | undefined;
    let pending: number | undefined;
    let connected = false;
    let connectedOnce = false;

    const trigger = () => {
      if (pending !== undefined) return;
      pending = window.setTimeout(() => {
        pending = undefined;
        if (!stopped) callback.current();
      }, 120);
    };

    const connect = () => {
      if (stopped) return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      apiResponse(PATH, { signal: current.signal, headers: { Accept: 'text/event-stream' } })
        .then(async (res) => {
          if (!res.body) throw new Error('实时连接没有正文');
          connected = true;
          if (connectedOnce) trigger();
          connectedOnce = true;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            for (;;) {
              const cut = buffer.indexOf('\n\n');
              if (cut < 0) break;
              const block = buffer.slice(0, cut);
              buffer = buffer.slice(cut + 2);
              for (const line of block.split('\n')) {
                if (!line.startsWith('data:')) continue;
                try {
                  const event = JSON.parse(line.slice(5).trim()) as { kind?: string };
                  if (event.kind) trigger();
                } catch {
                  // 忽略不完整的事件行，下一段再拼
                }
              }
            }
          }
          throw new Error('实时连接断了');
        })
        .catch((error: unknown) => {
          connected = false;
          if (stopped) return;
          if (error instanceof ApiError && error.status === 401) return;
          retry = window.setTimeout(connect, RECONNECT_MS);
        });
    };

    const visibility = () => {
      if (document.hidden) return;
      trigger();
      if (!connected) connect();
    };
    const online = () => {
      trigger();
      if (!connected) connect();
    };

    connect();
    fallback = window.setInterval(() => {
      if (!connected) trigger();
    }, FALLBACK_MS);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    return () => {
      stopped = true;
      controller?.abort();
      if (retry !== undefined) window.clearTimeout(retry);
      if (pending !== undefined) window.clearTimeout(pending);
      if (fallback !== undefined) window.clearInterval(fallback);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', online);
    };
  }, []);
}
