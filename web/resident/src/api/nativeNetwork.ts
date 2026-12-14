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
      return fetch(url === input.url ? input : new Request(url, input), init);
    }
    return fetch(withApiOrigin(input), init);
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
