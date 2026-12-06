(function (globalScope) {
  'use strict';

  const NEXT_SELECTORS = [
    '.ctrl.forward.next',
    '.ctrl.next'
  ];

  const PREV_SELECTORS = [
    '.ctrl.forward.prev',
    '.ctrl.backward.prev',
    '.ctrl.prev'
  ];

  function isElementActionable(el) {
    if (!el) return false;
    if (el.disabled) return false;
    const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    if (cls.includes('disabled') || el.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (rect && rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  function findBySelectors(selectors) {
    if (typeof document === 'undefined') return null;
    for (const sel of selectors) {
      if (!sel) continue;
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch (_) {
        continue;
      }
      for (const el of nodes) {
        if (isElementActionable(el)) return el;
      }
    }
    return null;
  }

  /**
   * Finds the next/previous episode anchor inside `.episodes` (including across
   * collapsed `<ul class="ep-range" style="display: none">` range buckets).
   */
  function findInEpisodesContainer(direction) {
    if (typeof document === 'undefined') return null;
    const episodesRoot = document.querySelector('.episodes');
    if (!episodesRoot) return null;

    const links = Array.from(
      episodesRoot.querySelectorAll('ul.ep-range a, li a[data-num], li a')
    );
    if (links.length === 0) return null;

    let activeIdx = links.findIndex((a) => a.classList && a.classList.contains('active'));
    if (activeIdx === -1 && typeof window !== 'undefined' && window.location) {
      const currentPath = window.location.pathname;
      activeIdx = links.findIndex((a) => {
        const href = a.getAttribute('href') || '';
        return href && currentPath && href.endsWith(currentPath);
      });
    }
    if (activeIdx === -1) return null;

    const targetIdx = direction === 'next' ? activeIdx + 1 : activeIdx - 1;
    const target = links[targetIdx];
    if (!target) return null;

    if (target.getAttribute('enabled') === '0' || target.getAttribute('aria-disabled') === 'true') {
      return null;
    }

    return target;
  }

  /**
   * Reads the currently active episode metadata from `.episodes` if present.
   */
  function getActiveEpisodeInfo() {
    if (typeof document === 'undefined') return null;
    const activeLink =
      document.querySelector('.episodes a.active') ||
      document.querySelector('a[data-num].active');
    if (!activeLink) return null;

    const num = activeLink.getAttribute('data-num') || (activeLink.textContent || '').trim();
    const li = typeof activeLink.closest === 'function' ? activeLink.closest('li') : null;
    const title = (li && li.getAttribute('title')) || '';
    const href = activeLink.getAttribute('href') || '';
    return { num, title, href };
  }

  /**
   * Dispatches the website's native Shift+N (next, keyCode 78) or B (prev, keyCode 66)
   * keyboard shortcut on `document.body` so it bubbles cleanly to `window`.
   */
  function dispatchNativeEpisodeShortcut(direction) {
    if (typeof document === 'undefined' || typeof KeyboardEvent === 'undefined') return false;
    const target = document.body || document.documentElement;
    if (!target || typeof target.dispatchEvent !== 'function') return false;

    const init =
      direction === 'next'
        ? {
            key: 'N',
            code: 'KeyN',
            keyCode: 78,
            which: 78,
            shiftKey: true,
            bubbles: true,
            cancelable: true
          }
        : {
            key: 'b',
            code: 'KeyB',
            keyCode: 66,
            which: 66,
            shiftKey: false,
            bubbles: true,
            cancelable: true
          };

    target.dispatchEvent(new KeyboardEvent('keydown', init));
    target.dispatchEvent(new KeyboardEvent('keyup', init));
    return true;
  }

  /**
   * Triggers Next / Prev episode using the website's native Shift+N / B shortcut first,
   * then `.ctrl.forward.next` / `.ctrl.forward.prev`, then `.episodes` list if needed.
   */
  function navigateEpisode(direction, customSelector = '') {
    const beforeInfo = getActiveEpisodeInfo();
    const hasChanged = () => {
      const afterInfo = getActiveEpisodeInfo();
      return Boolean(
        beforeInfo &&
        afterInfo &&
        beforeInfo.num &&
        afterInfo.num &&
        afterInfo.num !== beforeInfo.num
      );
    };

    const shortcutSent = !customSelector && dispatchNativeEpisodeShortcut(direction);
    if (shortcutSent && hasChanged()) {
      return { handled: true, via: direction === 'next' ? 'shift-n' : 'key-b' };
    }

    const selectors =
      direction === 'next'
        ? [customSelector, ...NEXT_SELECTORS]
        : [customSelector, ...PREV_SELECTORS];

    const target = findBySelectors(selectors) || findInEpisodesContainer(direction);
    if (!target) {
      return shortcutSent
        ? { handled: true, via: direction === 'next' ? 'shift-n' : 'key-b' }
        : { handled: false, reason: 'button-not-found' };
    }

    const clickIfUnchanged = () => {
      if (hasChanged()) return;
      target.click();
    };

    if (shortcutSent && typeof setTimeout === 'function') {
      setTimeout(clickIfUnchanged, 120);
    } else {
      clickIfUnchanged();
    }

    return {
      handled: true,
      tag: target.tagName,
      num: target.getAttribute ? target.getAttribute('data-num') : null,
      text: (target.textContent || target.getAttribute('title') || '').trim().slice(0, 60)
    };
  }

  const api = {
    NEXT_SELECTORS,
    PREV_SELECTORS,
    isElementActionable,
    getActiveEpisodeInfo,
    findInEpisodesContainer,
    dispatchNativeEpisodeShortcut,
    navigateEpisode
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.MugiwaraEpisodeNavigator = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
