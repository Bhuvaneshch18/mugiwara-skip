(function (globalScope) {
  'use strict';

  const DEFAULT_COLOR_HEX = '#FDD253';

  /**
   * Parses a hex string (#RGB or #RRGGBB) into { r, g, b }.
   */
  function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    const clean = hex.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(clean)) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16)
      };
    }
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16)
      };
    }
    return null;
  }

  /**
   * Extracts all RGB/Hex color tokens from a CSS color or background string.
   */
  function extractColorsFromCss(cssValue) {
    if (!cssValue || typeof cssValue !== 'string') return [];
    const colors = [];

    const rgbRegex = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)/gi;
    let match;
    while ((match = rgbRegex.exec(cssValue)) !== null) {
      const alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
      if (alpha > 0.05) {
        colors.push({
          r: Number(match[1]),
          g: Number(match[2]),
          b: Number(match[3])
        });
      }
    }

    const hexRegex = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
    while ((match = hexRegex.exec(cssValue)) !== null) {
      const parsed = parseHexColor(match[0]);
      if (parsed) colors.push(parsed);
    }

    return colors;
  }

  /**
   * Checks whether a CSS string contains a color matching targetHex (default #FDD253).
   */
  function matchesHighlightColor(cssValue, targetHex = DEFAULT_COLOR_HEX, maxChannelDelta = 32) {
    const target = parseHexColor(targetHex) || { r: 253, g: 210, b: 83 };
    const candidates = extractColorsFromCss(cssValue);
    for (const c of candidates) {
      if (
        Math.abs(c.r - target.r) <= maxChannelDelta &&
        Math.abs(c.g - target.g) <= maxChannelDelta &&
        Math.abs(c.b - target.b) <= maxChannelDelta
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Parses a CSS percentage like "92.6169%" into a finite float or null.
   */
  function parsePercentValue(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed.endsWith('%')) return null;
    const num = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(num) ? num : null;
  }

  /**
   * Parses a "start:end" attribute (e.g. mega-player intro="0:110" outro="1312:1386").
   */
  function parseColonRange(attrValue, duration) {
    if (typeof attrValue !== 'string') return null;
    const parts = attrValue.trim().split(':');
    if (parts.length !== 2) return null;
    const start = parseFloat(parts[0]);
    const end = parseFloat(parts[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) {
      return null;
    }
    const clampedEnd = Number.isFinite(duration) && duration > 0 ? Math.min(duration, end) : end;
    if (clampedEnd <= start) return null;
    return {
      start,
      end: clampedEnd,
      startPct: duration > 0 ? (start / duration) * 100 : 0,
      endPct: duration > 0 ? (clampedEnd / duration) * 100 : 0
    };
  }

  /**
   * Reads an element's horizontal start% and width% along its slider rail.
   */
  function getElementTimelineRangePct(el, railEl) {
    let leftPct = parsePercentValue(el.style && el.style.left);
    let widthPct = parsePercentValue(el.style && el.style.width);

    if (leftPct !== null && widthPct !== null) {
      return {
        leftPct: Math.max(0, Math.min(100, leftPct)),
        widthPct: Math.max(0, Math.min(100 - Math.max(0, leftPct), widthPct))
      };
    }

    if (railEl && typeof el.getBoundingClientRect === 'function') {
      const railRect = railEl.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      if (railRect.width > 10 && elRect.width > 0) {
        leftPct = ((elRect.left - railRect.left) / railRect.width) * 100;
        widthPct = (elRect.width / railRect.width) * 100;
        return {
          leftPct: Math.max(0, Math.min(100, leftPct)),
          widthPct: Math.max(0, Math.min(100, widthPct))
        };
      }
    }

    return null;
  }

  /**
   * Classifies a timeline segment element as 'intro' or 'outro'.
   */
  function classifySegmentElement(el, leftPct) {
    const className = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    const meta = [
      className,
      el.getAttribute && (el.getAttribute('data-type') || ''),
      el.getAttribute && (el.getAttribute('data-segment') || ''),
      el.getAttribute && (el.getAttribute('aria-label') || ''),
      el.getAttribute && (el.getAttribute('title') || '')
    ]
      .join(' ')
      .toLowerCase();

    if (/\b(jw-outro|mega-outro|outro|ending)\b/.test(meta)) return 'outro';
    if (/\b(jw-intro|mega-intro|intro|opening)\b/.test(meta)) return 'intro';

    return leftPct >= 50 ? 'outro' : 'intro';
  }

  function findPlayerRoot(video) {
    if (typeof video.closest === 'function') {
      const match =
        video.closest('.jwplayer') ||
        video.closest('mega-player') ||
        video.closest('media-player') ||
        video.closest('#megaplay-player');
      if (match) return match;
    }
    return video.parentElement || (typeof document !== 'undefined' ? document.body : null);
  }

  /**
   * Inspects JW Player (.jw-intro / .jw-outro / #FDD253) and MegaPlay Vidstack
   * (<mega-player intro="..." outro="..."> / .mega-skip-seg) for intro/outro segments.
   */
  function detectSegments(video, targetHex = DEFAULT_COLOR_HEX) {
    if (!video || !Number.isFinite(video.duration) || video.duration < 20) {
      return { intro: null, outro: null, all: [] };
    }

    const duration = video.duration;
    const playerRoot = findPlayerRoot(video);
    if (!playerRoot || typeof playerRoot.querySelectorAll !== 'function') {
      return { intro: null, outro: null, all: [] };
    }

    const segments = [];

    // 1. Direct <mega-player intro="0:110" outro="1312:1386"> attributes (MegaPlay Vidstack)
    const megaEl =
      (playerRoot.tagName === 'MEGA-PLAYER' ? playerRoot : null) ||
      (typeof video.closest === 'function' && video.closest('mega-player')) ||
      (typeof document !== 'undefined' && document.querySelector('mega-player'));

    if (megaEl && typeof megaEl.getAttribute === 'function') {
      const introRange = parseColonRange(megaEl.getAttribute('intro'), duration);
      if (introRange) {
        segments.push({ kind: 'intro', ...introRange, source: 'mega-attr' });
      }
      const outroRange = parseColonRange(megaEl.getAttribute('outro'), duration);
      if (outroRange) {
        segments.push({ kind: 'outro', ...outroRange, source: 'mega-attr' });
      }
    }

    const railEl =
      playerRoot.querySelector('.jw-slider-time .jw-rail') ||
      playerRoot.querySelector('.jw-slider-time') ||
      playerRoot.querySelector('.jw-slider-container') ||
      playerRoot.querySelector('media-time-slider') ||
      playerRoot.querySelector('[class*="progress" i]');

    const candidateNodes = new Set();
    const explicitSelectors = [
      '.jw-outro',
      '.jw-intro',
      '.jw-cue',
      '.mega-skip-seg',
      '.mega-intro',
      '.mega-outro',
      '.jw-slider-time div',
      '.jw-slider-container div',
      '.jw-rail div',
      'media-time-slider div',
      '[class*="intro" i]',
      '[class*="outro" i]',
      '[class*="cue" i]'
    ];

    for (const sel of explicitSelectors) {
      const found = playerRoot.querySelectorAll(sel);
      for (const node of found) {
        candidateNodes.add(node);
      }
    }

    if (candidateNodes.size === 0 && typeof document !== 'undefined' && document.querySelectorAll) {
      for (const node of document.querySelectorAll('.jw-outro, .jw-intro, .mega-skip-seg')) {
        candidateNodes.add(node);
      }
    }

    for (const el of candidateNodes) {
      const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
      if (
        cls.includes('jw-progress') ||
        cls.includes('jw-buffer') ||
        cls.includes('jw-knob') ||
        cls.includes('jw-rail') ||
        cls.includes('jw-slider-container') ||
        cls.includes('vds-slider-track') ||
        cls.includes('vds-slider-chapter')
      ) {
        continue;
      }

      const isExplicitMarker =
        cls.includes('jw-outro') ||
        cls.includes('jw-intro') ||
        cls.includes('mega-skip-seg') ||
        cls.includes('mega-intro') ||
        cls.includes('mega-outro') ||
        /\b(intro|outro)\b/.test(cls);

      const inlineBg = el.style ? `${el.style.backgroundColor || ''} ${el.style.background || ''}` : '';
      let computedBg = '';
      if (!isExplicitMarker && typeof getComputedStyle === 'function') {
        try {
          const cs = getComputedStyle(el);
          computedBg = `${cs.backgroundColor || ''} ${cs.backgroundImage || ''}`;
        } catch (_) {
          computedBg = '';
        }
      }

      const isHighlightColored =
        matchesHighlightColor(inlineBg, targetHex) ||
        matchesHighlightColor(computedBg, targetHex);

      if (!isExplicitMarker && !isHighlightColored) {
        continue;
      }

      const rangePct = getElementTimelineRangePct(el, railEl);
      if (!rangePct || rangePct.widthPct < 0.25 || rangePct.widthPct > 65) {
        continue;
      }

      const kind = classifySegmentElement(el, rangePct.leftPct);
      const start = (rangePct.leftPct / 100) * duration;
      const end = ((rangePct.leftPct + rangePct.widthPct) / 100) * duration;

      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        continue;
      }

      segments.push({
        kind,
        start,
        end,
        startPct: rangePct.leftPct,
        endPct: rangePct.leftPct + rangePct.widthPct,
        source: isExplicitMarker ? 'jw-class' : 'color-#FDD253'
      });
    }

    let intro = null;
    let outro = null;

    for (const seg of segments) {
      if (seg.kind === 'intro') {
        if (!intro || seg.source === 'mega-attr' || seg.source === 'jw-class') {
          intro = seg;
        }
      } else if (seg.kind === 'outro') {
        if (!outro || seg.source === 'mega-attr' || seg.source === 'jw-class') {
          outro = seg;
        }
      }
    }

    return { intro, outro, all: segments };
  }

  /**
   * Checks if a skip button element is visibly rendered (not display:none or hidden attr).
   */
  function isSkipButtonVisible(el) {
    if (!el) return false;
    if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return false;
    if (el.style && el.style.display === 'none') return false;
    if (typeof getComputedStyle === 'function') {
      try {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
      } catch (_) {
        // Ignore mock errors
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width <= 0 && rect.height <= 0) return false;
    }
    return true;
  }

  /**
   * Looks for a visible DOM Skip Intro / Skip Outro button across JWPlayer (`#skip-intro-megaplay`,
   * `#skip-outro-megaplay`, `a.zbtn`) and Vidstack (`.mega-skip`).
   */
  function findVisibleSkipButton(kind) {
    if (typeof document === 'undefined') return null;

    const selectors =
      kind === 'intro'
        ? [
            '#skip-intro-megaplay',
            '[id*="skip-intro" i]',
            '[id*="skip_intro" i]',
            '.mega-skip',
            '.jw-skip',
            '#overlay-control-megaplay a.zbtn',
            'a[class*="skip" i]',
            'button[class*="skip" i]',
            'div[role="button"][class*="skip" i]'
          ]
        : [
            '#skip-outro-megaplay',
            '[id*="skip-outro" i]',
            '[id*="skip_outro" i]',
            '.mega-skip',
            '#overlay-control-megaplay a.zbtn',
            'a[class*="skip" i]',
            'button[class*="skip" i]',
            'div[role="button"][class*="skip" i]'
          ];

    for (const sel of selectors) {
      let list;
      try {
        list = document.querySelectorAll(sel);
      } catch (_) {
        continue;
      }
      for (const el of list) {
        if (!isSkipButtonVisible(el)) continue;

        const id = (el.id || '').toLowerCase();
        const text = (el.textContent || (el.getAttribute && el.getAttribute('aria-label')) || '').toLowerCase();
        if (kind === 'intro') {
          if (
            id.includes('intro') ||
            /intro|opening|\bop\b/.test(text) ||
            (typeof el.matches === 'function' && el.matches('.jw-skip'))
          ) {
            return el;
          }
        } else if (kind === 'outro') {
          if (id.includes('outro') || /outro|ending|\bed\b/.test(text)) {
            return el;
          }
        }
      }
    }
    return null;
  }

  const api = {
    DEFAULT_COLOR_HEX,
    parseHexColor,
    extractColorsFromCss,
    matchesHighlightColor,
    parsePercentValue,
    parseColonRange,
    getElementTimelineRangePct,
    classifySegmentElement,
    detectSegments,
    isSkipButtonVisible,
    findVisibleSkipButton
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.MugiwaraSegmentDetector = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
