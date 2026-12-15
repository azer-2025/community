import { Capacitor } from '@capacitor/core';

// Native WebViews also use localhost, but they connect to the real remote API.
export function isLocalFamilyBrowser() {
  return !Capacitor.isNativePlatform() && ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
}
