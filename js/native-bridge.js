/**
 * BUDDY Native Bridge & User Error Telemetry
 * - Routes relative `/api/...` calls to live backend URL when running inside Capacitor (iOS/Android)
 * - Reports live user-side JS/Promise/API errors to `/api/system/client-error` for Sentinel Monitoring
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

  if (!window.BUDDY_API_BASE) {
    window.BUDDY_API_BASE = localStorage.getItem('buddy_api_base') || '';
  }

  const _origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  const _baseUrl = String(window.BUDDY_API_BASE || '').replace(/\/+$/, '');
  const _reportedCache = new Set();

  function _getActiveUsername() {
    try {
      const cu = window.AppState?.currentUser;
      if (cu && (cu.username || cu.name)) return cu.username || cu.name;
      const raw = localStorage.getItem('user_profile') || localStorage.getItem('buddy_user');
      if (raw) {
        const p = JSON.parse(raw);
        if (p && (p.username || p.name)) return p.username || p.name;
      }
    } catch (e) { }
    return 'guest';
  }

  function _getDeviceLabel() {
    const w = window.innerWidth || 0;
    const dev = w <= 640 ? 'Mobile' : (w <= 1024 ? 'Tablet' : 'Desktop');
    return `${dev} ${w}px`;
  }

  function reportUserError(type, message, details) {
    if (!_origFetch || !message) return;
    const sig = type + ':' + String(message).slice(0, 120);
    if (_reportedCache.has(sig)) return;
    _reportedCache.add(sig);
    setTimeout(() => _reportedCache.delete(sig), 30000);

    const url = (window.BUDDY_IS_NATIVE && _baseUrl)
      ? (_baseUrl + '/api/system/client-error')
      : '/api/system/client-error';

    try {
      _origFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          message: String(message).slice(0, 300),
          user: _getActiveUsername(),
          device: _getDeviceLabel(),
          details: details ? String(details).slice(0, 300) : null
        })
      }).catch(() => { });
    } catch (e) { }
  }

  window.BuddyErrorReporter = { report: reportUserError };

  // Wrap fetch for Capacitor native routing + automatic API failure telemetry
  if (_origFetch) {
    window.fetch = async function (input, init) {
      let targetInput = input;
      if (window.BUDDY_IS_NATIVE && _baseUrl && typeof input === 'string' && input.startsWith('/api/')) {
        targetInput = _baseUrl + input;
      }
      const urlStr = typeof targetInput === 'string' ? targetInput : (targetInput && targetInput.url) || '';
      try {
        const res = await _origFetch(targetInput, init);
        if (!res.ok && res.status >= 500 && !urlStr.includes('/api/system/client-error')) {
          reportUserError('USER_API_ERROR', `HTTP ${res.status} on ${urlStr.split('?')[0]}`);
        }
        return res;
      } catch (err) {
        if (!urlStr.includes('/api/system/client-error') && !urlStr.includes('/api/system/status')) {
          reportUserError('USER_NETWORK_ERROR', `${err.message || 'Network error'} on ${urlStr.split('?')[0]}`);
        }
        throw err;
      }
    };
  }

  window.addEventListener('error', (ev) => {
    if (!ev || !ev.message) return;
    const src = ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno || 0})` : '';
    reportUserError('USER_JS_ERROR', ev.message + src);
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Unhandled promise rejection';
    reportUserError('USER_PROMISE_ERROR', reason);
  });
})();
