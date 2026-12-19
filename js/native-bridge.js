/**
 * BUDDY Native Bridge (App Store & Play Store / Capacitor Readiness)
 * - Routes relative `/api/...` calls to live backend URL when running inside Capacitor (iOS/Android)
 * - Exposes `window.BUDDY_IS_NATIVE` and `window.BUDDY_API_BASE`
 */
(function () {
  if (typeof window === 'undefined') return;

  const isCapacitor = Boolean(
    window.Capacitor &&
    (typeof window.Capacitor.isNativePlatform === 'function'
      ? window.Capacitor.isNativePlatform()
      : (window.Capacitor.platform && window.Capacitor.platform !== 'web'))
  );
  const isNativeProto = window.location.protocol === 'capacitor:' || window.location.protocol === 'file:';
  window.BUDDY_IS_NATIVE = isCapacitor || isNativeProto;

  // Set your live Vercel / production API URL here before building iOS/Android store binaries
  if (!window.BUDDY_API_BASE) {
    window.BUDDY_API_BASE = localStorage.getItem('buddy_api_base') || '';
  }

  if (window.BUDDY_IS_NATIVE) {
    document.documentElement.classList.add('is-native-app');
    if (typeof window.fetch === 'function' && window.BUDDY_API_BASE) {
      const origFetch = window.fetch.bind(window);
      const base = String(window.BUDDY_API_BASE).replace(/\/+$/, '');
      window.fetch = function (input, init) {
        if (typeof input === 'string' && input.startsWith('/api/')) {
          return origFetch(base + input, init);
        }
        return origFetch(input, init);
      };
    }
  }
})();
