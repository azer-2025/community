import { Capacitor } from '@capacitor/core';

export function installNativeNetwork() {
  if (!Capacitor.isNativePlatform()) return;
  const origin = new URL(import.meta.env.VITE_NATIVE_API_ORIGIN);
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
    throw new Error('Native resident API requires an HTTPS origin');
  }
  if (window.location.pathname === '/') window.history.replaceState(window.history.state, '', '/r/');

  const withApiOrigin = (input: string | URL) => {
    const url = new URL(input, window.location.href);
    if (
      url.protocol === window.location.protocol &&
      url.host === window.location.host &&
      url.pathname.startsWith('/api/')
    ) {
      return new URL(url.pathname + url.search, origin).href;
    }
    return input;
  };

  const fetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (input instanceof Request) {
      const url = withApiOrigin(input.url);
      if (url === input.url) return fetch(input, init);
      const nextInit: RequestInit = init?.mode === 'same-origin' ? { ...init, mode: 'cors' } : { ...init };
      if (input.mode === 'same-origin' && !nextInit.mode) nextInit.mode = 'cors';
      return fetch(new Request(url, input), nextInit);
    }
    const nextUrl = withApiOrigin(input);
    const nextInit =
      nextUrl !== input && init?.mode === 'same-origin' ? { ...init, mode: 'cors' as const } : init;
    return fetch(nextUrl, nextInit);
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async: boolean = true,
    username?: string | null,
    password?: string | null,
  ) {
    return open.call(this, method, withApiOrigin(url), async, username, password);
  };
}
