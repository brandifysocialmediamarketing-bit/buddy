/**
 * BUDDY Universal Auto-Adaptive Layout Engine
 * Guarantees 100% fluid, responsive, cross-device layout adaptation across:
 * - Mobile Phones (iPhone, Android, Samsung, Pixel)
 * - Tablets & iPads (Portrait & Landscape)
 * - Foldables (Samsung Galaxy Z Fold cover/inner screens)
 * - Laptops, Desktops, & Ultra-wide displays
 * - Dynamic Virtual Keyboards & Safe Area Insets
 */

(function () {
  'use strict';

  const docEl = document.documentElement;

  function updateMetrics() {
    try {
      const vv = window.visualViewport;
      const innerW = window.innerWidth;
      const innerH = window.innerHeight;

      // Real visible viewport height & width
      const vh = vv ? vv.height : innerH;
      const vw = vv ? vv.width : innerW;
      const offsetTop = vv ? vv.offsetTop : 0;
      const bottomInset = Math.max(0, innerH - (offsetTop + vh));

      const msgInp = document.getElementById('message-input');
      const activeEl = document.activeElement;
      const nonTextTypes = new Set(['checkbox', 'radio', 'file', 'range', 'color', 'button', 'submit', 'reset', 'hidden']);
      const isTextInputFocused = Boolean(activeEl && (
        activeEl === msgInp ||
        activeEl.tagName === 'TEXTAREA' ||
        (activeEl.tagName === 'INPUT' && !nonTextTypes.has((activeEl.type || 'text').toLowerCase()))
      ));

      const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
      const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isAndroid = /Android/i.test(navigator.userAgent || '');

      // Virtual keyboard height detection (only on touch/mobile/tablet or actual viewport shrink)
      const isKeyboardOpen = bottomInset > 50 || ((isTouch || isIos || isAndroid) && vw <= 1024 && isTextInputFocused);

      // Update CSS variables on document root
      docEl.style.setProperty('--app-vh', `${Math.round(vh)}px`);
      docEl.style.setProperty('--app-vw', `${Math.round(vw)}px`);
      docEl.style.setProperty('--app-height', `${Math.round(vh)}px`);
      docEl.style.setProperty('--app-top', `${Math.round(offsetTop)}px`);
      docEl.style.setProperty('--keyboard-height', `${Math.round(bottomInset)}px`);

      // Device categorization
      let device = 'desktop';
      if (vw <= 360) {
        device = 'fold-narrow'; // Ultra-narrow fold cover screen
      } else if (vw <= 768) {
        device = 'mobile';
      } else if (vw <= 1024) {
        device = 'tablet';
      } else {
        device = 'desktop';
      }

      const orientation = vw > vh ? 'landscape' : 'portrait';

      // Set dataset attributes for targetable CSS
      docEl.dataset.device = device;
      docEl.dataset.orientation = orientation;
      docEl.dataset.keyboard = isKeyboardOpen ? 'open' : 'closed';
      docEl.dataset.touch = isTouch ? 'true' : 'false';
      docEl.dataset.os = isIos ? 'ios' : (isAndroid ? 'android' : 'desktop');

      document.body.classList.toggle('keyboard-visible', isKeyboardOpen);

      // Auto-scroll chat to bottom if chat is open
      const isChatOpen = document.body.classList.contains('chat-open') ||
                         docEl.classList.contains('chat-open') ||
                         document.getElementById('app-screen')?.classList.contains('chat-open');
      if (isChatOpen) {
        if (window.scrollY !== 0 || window.pageYOffset !== 0) {
          window.scrollTo(0, 0);
        }
        if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
        if (docEl.scrollTop !== 0) docEl.scrollTop = 0;

        const msgs = document.getElementById('messages-area');
        if (msgs) {
          msgs.scrollTop = msgs.scrollHeight;
        }
      }

      // Prevent iOS Safari from pushing the auth/login screen off-screen on virtual keyboard focus
      const authScreen = document.getElementById('auth-screen');
      const isAuthActive = authScreen && !authScreen.classList.contains('hidden');
      if (isAuthActive) {
        if (window.scrollY !== 0 || window.pageYOffset !== 0) {
          window.scrollTo(0, 0);
        }
        if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
        if (docEl.scrollTop !== 0) docEl.scrollTop = 0;
      }
    } catch (err) {
      console.warn('[AdaptiveEngine] updateMetrics error:', err);
    }
  }

  // Initial immediate run
  updateMetrics();

  // Listeners for all viewport change sources
  window.addEventListener('resize', updateMetrics, { passive: true });
  window.addEventListener('orientationchange', () => {
    setTimeout(updateMetrics, 100);
    setTimeout(updateMetrics, 350);
  }, { passive: true });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateMetrics, { passive: true });
    window.visualViewport.addEventListener('scroll', updateMetrics, { passive: true });
  }

  // Double check on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateMetrics);
  } else {
    setTimeout(updateMetrics, 0);
  }

  // Handle mobile auth form focus without window displacement
  document.addEventListener('focusin', (e) => {
    const authScreen = document.getElementById('auth-screen');
    if (authScreen && !authScreen.classList.contains('hidden') && e.target.closest && e.target.closest('.auth-card')) {
      updateMetrics();
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      document.body.scrollTop = 0;
      [100, 300].forEach(delay => {
        setTimeout(() => {
          updateMetrics();
          if (window.scrollY !== 0) window.scrollTo(0, 0);
          document.body.scrollTop = 0;
          if (typeof e.target.scrollIntoView === 'function') {
            e.target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }, delay);
      });
    }
  });

  document.addEventListener('focusout', (e) => {
    const authScreen = document.getElementById('auth-screen');
    if (authScreen && !authScreen.classList.contains('hidden') && e.target.closest && e.target.closest('.auth-card')) {
      setTimeout(() => {
        updateMetrics();
        if (window.scrollY !== 0) window.scrollTo(0, 0);
        document.body.scrollTop = 0;
      }, 100);
    }
  });

  // Expose global controller
  window.BuddyAdaptive = {
    recompute: updateMetrics,
    getDevice: () => docEl.dataset.device || 'desktop',
    getOrientation: () => docEl.dataset.orientation || 'portrait',
    isKeyboardOpen: () => docEl.dataset.keyboard === 'open',
    isTouch: () => docEl.dataset.touch === 'true'
  };
})();
