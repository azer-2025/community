import { useEffect, useRef } from 'react';
import { ApiError, apiStreamResponse } from './client';

const PATH = '/api/merchant/shop/events';
const RECONNECT_MS = 5_000;
const FALLBACK_MS = 30_000;

/**
 * 商户端后台的实时事件（docs/rules/shop.md「实时同步」）。
 * 服务端只推送当前账号可管理门店的事件；收到事件后重新请求页面数据。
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
      apiStreamResponse(PATH, current.signal)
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
                  // 不完整的事件行，忽略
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
