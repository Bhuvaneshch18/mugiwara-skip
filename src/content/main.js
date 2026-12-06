(function () {
  'use strict';

  const Settings = window.MugiwaraSettings;
  const Detector = window.MugiwaraSegmentDetector;
  const Vlc = window.MugiwaraVlcController;
  const Navigator = window.MugiwaraEpisodeNavigator;

  if (!Settings || !Detector || !Vlc || !Navigator) return;

  let settings = { ...Settings.DEFAULT_SETTINGS };
  let activeVideo = null;
  let lastVideoSrc = '';
  let introSkippedForSrc = false;
  let introSeekAttempts = 0;
  let outroTriggeredForSrc = false;
  let autoPlayCompletedForSrc = false;
  let autoPlayAttempts = 0;
  let lastAutoPlayAttemptAt = 0;
  let userManuallyPaused = false;
  let autoMutedForAutoplay = false;
  let lastIntroSkipAt = 0;
  let lastOutroTriggerAt = 0;
  let lastEpisodeNavAt = 0;
  let lastEpSignature = '';
  let lastAutoPlayTopSig = '';
  let cachedSegments = { intro: null, outro: null, all: [] };
  let lastStateBroadcastAt = 0;

  const RELAYED_VLC_KEYS = new Set([
    ' ', 'k', 'f', 'm', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
    '[', ']', '{', '}', '-', '_', '=', '+', 'backspace', '\\',
    'e', 's', 'a', 'c', 'l', 'v', 'n', 'p'
  ]);

  function safeSendRuntimeMessage(message, onResponse) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    try {
      chrome.runtime.sendMessage(message, (resp) => {
        void chrome.runtime.lastError;
        if (typeof onResponse === 'function') onResponse(resp);
      });
    } catch (_) {
      // Ignore invalidated extension context after extension reload
    }
  }

  /**
   * Triggers a native <button> skip click, never invoking `href="javascript:;"` links.
   */
  function triggerSkipElement(el) {
    if (!el) return;
    const href = (el.getAttribute && el.getAttribute('href')) || '';
    if (href.trim().toLowerCase().startsWith('javascript:')) {
      return;
    }
    el.click();
  }

  /**
   * Seeks both via JWPlayer/handle-bridge postMessage AND directly on `<video>`.
   */
  function seekPlayer(targetSeconds) {
    if (!activeVideo || !Number.isFinite(targetSeconds)) return;
    const dur = Number.isFinite(activeVideo.duration) ? activeVideo.duration : targetSeconds + 1;
    const clamped = Math.max(0, Math.min(dur - 0.5, targetSeconds));

    try {
      window.postMessage(JSON.stringify({ event: 'seek', time: clamped }), '*');
    } catch (_) {
      // Ignore postMessage failure
    }
    try {
      activeVideo.currentTime = clamped;
    } catch (_) {
      // Ignore seek error while unready
    }
  }

  function requestEpisodeChange(direction, reason, onFallback) {
    const now = Date.now();
    if (now - lastEpisodeNavAt < 1800) return false;
    lastEpisodeNavAt = now;

    if (window.top === window) {
      const customSel =
        direction === 'next' ? settings.customNextSelector : settings.customPrevSelector;
      const res = Navigator.navigateEpisode(direction, customSel);
      if ((!res || !res.handled) && typeof onFallback === 'function') {
        onFallback();
      }
      return true;
    }

    const msgType =
      direction === 'next' ? 'MUGIWARA_NEXT_EPISODE' : 'MUGIWARA_PREV_EPISODE';
    let fallbackExecuted = false;
    const runFallbackOnce = () => {
      if (fallbackExecuted) return;
      fallbackExecuted = true;
      if (typeof onFallback === 'function') onFallback();
    };

    safeSendRuntimeMessage({ type: msgType, reason }, (resp) => {
      const relayedOk = resp && resp.topResp && resp.topResp.handled;
      if (!relayedOk) {
        // Backup bridge via window.top.postMessage in case runtime relay failed
        try {
          if (window.top && window.top !== window) {
            window.top.postMessage({ source: 'mugiwara-ext', type: msgType, reason }, '*');
          }
        } catch (_) {
          // Ignore cross-origin postMessage restrictions
        }
        setTimeout(runFallbackOnce, 350);
      }
    });
    return true;
  }

  const vlcController = new Vlc.VlcPlayerController({
    settings,
    onSeek: (targetSeconds) => seekPlayer(targetSeconds),
    onNextEpisode: (reason) => requestEpisodeChange('next', reason),
    onPrevEpisode: (reason) => requestEpisodeChange('prev', reason)
  });

  function findPrimaryVideo() {
    const jwVideo = document.querySelector('video.jw-video.jw-reset');
    if (jwVideo) return jwVideo;

    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;

    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best || videos[0];
  }

  function refreshSegments() {
    if (!activeVideo) {
      cachedSegments = { intro: null, outro: null, all: [] };
      return;
    }
    cachedSegments = Detector.detectSegments(activeVideo, settings.skipSegmentColor);
  }

  function broadcastPlayerState(force = false) {
    if (!activeVideo) return;
    const now = Date.now();
    if (!force && now - lastStateBroadcastAt < 900) return;
    lastStateBroadcastAt = now;

    safeSendRuntimeMessage({
      type: 'MUGIWARA_PLAYER_STATE',
      payload: {
        hasVideo: true,
        isJwPlayer: activeVideo.classList.contains('jw-video'),
        paused: activeVideo.paused,
        currentTime: activeVideo.currentTime || 0,
        duration: Number.isFinite(activeVideo.duration) ? activeVideo.duration : 0,
        playbackRate: activeVideo.playbackRate || 1,
        volume: activeVideo.volume ?? 1,
        muted: Boolean(activeVideo.muted),
        intro: cachedSegments.intro,
        outro: cachedSegments.outro,
        host: window.location.hostname
      }
    });
  }

  /**
   * Auto-Play handler for anikoto.cz (`#player .play`) and embedded player iframes.
   */
  function tryAutoPlayTopPage() {
    if (!settings.autoPlay || window.top !== window) return;

    const playerEl = document.getElementById('player');
    if (!playerEl) return;

    const hasIframe = Boolean(playerEl.querySelector('iframe'));
    if (hasIframe) return;

    const playOverlay = playerEl.querySelector('.play');
    if (!playOverlay) return;

    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(playOverlay) : null;
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;

    const epInfo = Navigator.getActiveEpisodeInfo();
    const sig = epInfo ? `${epInfo.num}|${epInfo.href}` : window.location.pathname;
    if (sig === lastAutoPlayTopSig) return;

    lastAutoPlayTopSig = sig;
    playOverlay.click();
  }

  function tryAutoPlayVideo() {
    if (!settings.autoPlay || !activeVideo || autoPlayCompletedForSrc || userManuallyPaused) return;

    if (!activeVideo.paused && activeVideo.currentTime > 0.3) {
      autoPlayCompletedForSrc = true;
      return;
    }

    const now = Date.now();
    if (now - lastAutoPlayAttemptAt < 450) return;
    if (autoPlayAttempts >= 12) {
      autoPlayCompletedForSrc = true;
      return;
    }

    // Wait until media has a source attached before attempting play()
    const hasSource = Boolean(activeVideo.currentSrc || activeVideo.src || activeVideo.readyState > 0);
    if (!hasSource) return;

    lastAutoPlayAttemptAt = now;
    autoPlayAttempts += 1;

    const jwPlayBtn =
      document.querySelector('.jw-display-icon-container .jw-icon-display') ||
      document.querySelector('.jw-icon-display[role="button"]') ||
      document.querySelector('.jw-icon-playback[aria-label="Play"]') ||
      document.querySelector('.vds-play-button, media-play-button');

    if (jwPlayBtn && activeVideo.paused) {
      jwPlayBtn.click();
    }

    const playPromise = activeVideo.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Chrome blocks unmuted autoplay in newly loaded cross-origin iframes;
        // fall back to muted autoplay and restore audio on next user interaction.
        if (activeVideo && activeVideo.paused) {
          if (!activeVideo.muted) {
            autoMutedForAutoplay = true;
            activeVideo.muted = true;
          }
          activeVideo.play().catch(() => {});
        }
      });
    }
  }

  function skipOutroViaPlayer(outro) {
    const skipOutroBtn = Detector.findVisibleSkipButton('outro');
    if (skipOutroBtn) {
      triggerSkipElement(skipOutroBtn);
    }
    if (outro && activeVideo && Number.isFinite(activeVideo.duration)) {
      const target = Math.min(activeVideo.duration - 0.5, outro.end + 0.2);
      if (activeVideo.currentTime < target - 1) {
        seekPlayer(target);
      }
    }
  }

  function evaluateAutoSkip() {
    if (!activeVideo) return;

    const srcKey = `${activeVideo.currentSrc || activeVideo.src || ''}|${Math.round(activeVideo.duration || 0)}`;
    if (srcKey !== lastVideoSrc) {
      lastVideoSrc = srcKey;
      introSkippedForSrc = false;
      introSeekAttempts = 0;
      outroTriggeredForSrc = false;
      autoPlayCompletedForSrc = false;
      autoPlayAttempts = 0;
      userManuallyPaused = false;
    }

    tryAutoPlayVideo();

    if (!Number.isFinite(activeVideo.duration) || activeVideo.duration < 20) {
      return;
    }

    refreshSegments();

    const cur = activeVideo.currentTime;
    const dur = activeVideo.duration;
    const now = Date.now();
    const cooldownMs = settings.autoSkipCooldownMs || 4000;
    const introCooldownOk = now - lastIntroSkipAt >= Math.min(1800, cooldownMs);
    const outroCooldownOk = now - lastOutroTriggerAt >= cooldownMs;
    const playbackActive = !activeVideo.paused && activeVideo.readyState >= 2;

    // 1. Auto-Skip Intro (#skip-intro-megaplay / #skip-intro-handle / .mega-skip / .jw-intro / #FDD253)
    if (settings.autoSkipIntro && !introSkippedForSrc && introCooldownOk) {
      const skipIntroBtn = Detector.findVisibleSkipButton('intro');
      const intro = cachedSegments.intro;

      if (intro && (playbackActive || cur > 0.1) && cur >= intro.start && cur < intro.end - 0.8) {
        if (cur < 0.35 && !skipIntroBtn) return;
        lastIntroSkipAt = now;
        introSeekAttempts += 1;
        const target = Math.min(dur - 1, intro.end + 0.2);
        seekPlayer(target);
        if (skipIntroBtn) triggerSkipElement(skipIntroBtn);

        setTimeout(() => {
          if (!activeVideo) return;
          if (activeVideo.currentTime >= intro.end - 3 || introSeekAttempts >= 4) {
            introSkippedForSrc = true;
          }
        }, 450);
        return;
      }

      if (skipIntroBtn && cur < dur * 0.45 && (playbackActive || cur > 0.1)) {
        lastIntroSkipAt = now;
        introSeekAttempts += 1;
        triggerSkipElement(skipIntroBtn);
        seekPlayer(Math.min(dur - 1, cur + 85));

        setTimeout(() => {
          if (!activeVideo) return;
          if (activeVideo.currentTime > cur + 15 || introSeekAttempts >= 4) {
            introSkippedForSrc = true;
          }
        }, 450);
        return;
      }
    }

    // 2. Outro handling: advance to next episode when Auto-Next Outro is enabled
    // (pausing outro immediately and skipping if no next episode is available).
    const lead = Number.isFinite(settings.outroLeadSeconds) ? settings.outroLeadSeconds : 0.5;
    const outro = cachedSegments.outro;
    const skipOutroBtn = Detector.findVisibleSkipButton('outro');
    const inOutroBtn = Boolean(skipOutroBtn && cur > Math.min(dur * 0.45, 120));
    const inOutroSeg = Boolean(outro && cur >= Math.max(0, outro.start - lead));

    if (!outroTriggeredForSrc && outroCooldownOk && (inOutroBtn || inOutroSeg)) {
      outroTriggeredForSrc = true;
      lastOutroTriggerAt = now;

      if (settings.autoNextBeforeOutro) {
        if (!activeVideo.paused) {
          activeVideo.pause();
        }
        requestEpisodeChange('next', inOutroBtn ? 'outro-button' : 'before-outro', () => {
          skipOutroViaPlayer(outro);
          if (activeVideo && activeVideo.paused && !userManuallyPaused) {
            activeVideo.play().catch(() => {});
          }
        });
      } else {
        skipOutroViaPlayer(outro);
      }
    }
  }

  function bindVideo(video) {
    if (!video || video === activeVideo) return;
    activeVideo = video;
    introSkippedForSrc = false;
    introSeekAttempts = 0;
    outroTriggeredForSrc = false;
    autoPlayCompletedForSrc = false;
    autoPlayAttempts = 0;
    userManuallyPaused = false;

    vlcController.attach(video);

    video.addEventListener('timeupdate', () => {
      evaluateAutoSkip();
      broadcastPlayerState(false);
    });

    video.addEventListener('loadedmetadata', () => {
      introSkippedForSrc = false;
      introSeekAttempts = 0;
      outroTriggeredForSrc = false;
      autoPlayCompletedForSrc = false;
      autoPlayAttempts = 0;
      userManuallyPaused = false;
      tryAutoPlayVideo();
      refreshSegments();
      broadcastPlayerState(true);
    });

    video.addEventListener('canplay', () => {
      tryAutoPlayVideo();
    });

    video.addEventListener('ended', () => {
      if (settings.autoNextBeforeOutro && !outroTriggeredForSrc) {
        outroTriggeredForSrc = true;
        requestEpisodeChange('next', 'ended');
      }
    });

    video.addEventListener('play', () => {
      userManuallyPaused = false;
      autoPlayCompletedForSrc = true;
      broadcastPlayerState(true);
    });

    video.addEventListener('pause', () => {
      if (video.currentTime > 1.5 && !video.ended) {
        userManuallyPaused = true;
      }
      broadcastPlayerState(true);
    });

    tryAutoPlayVideo();
    refreshSegments();
    broadcastPlayerState(true);
  }

  function scanForVideo() {
    const found = findPrimaryVideo();
    if (found && found !== activeVideo) {
      bindVideo(found);
    }
  }

  function observeEpisodeList() {
    if (window.top !== window) return;
    const epInfo = Navigator.getActiveEpisodeInfo();
    const sig = epInfo ? `${epInfo.num}|${epInfo.href}` : '';
    if (sig && sig !== lastEpSignature) {
      lastEpSignature = sig;
      introSkippedForSrc = false;
      introSeekAttempts = 0;
      outroTriggeredForSrc = false;
      lastAutoPlayTopSig = '';
    }
    tryAutoPlayTopPage();
  }

  // Restore audio if Chrome required muted start for cross-origin iframe autoplay
  if (typeof window !== 'undefined') {
    const restoreAutoMute = () => {
      if (autoMutedForAutoplay && activeVideo) {
        autoMutedForAutoplay = false;
        activeVideo.muted = false;
      }
    };
    window.addEventListener('pointerdown', restoreAutoMute, true);
    window.addEventListener('keydown', restoreAutoMute, true);
  }

  // Lock VLC player controls onto the player regardless of where focus is on the website
  // (except text inputs/textareas/selects/contentEditable).
  const seenKeyEventIds = new Set();

  function executeRelayedKey(keyEvent, eventId) {
    if (!activeVideo || !keyEvent) return;
    if (eventId) {
      if (seenKeyEventIds.has(eventId)) return;
      seenKeyEventIds.add(eventId);
      if (seenKeyEventIds.size > 60) {
        const first = seenKeyEventIds.values().next().value;
        seenKeyEventIds.delete(first);
      }
    }
    vlcController.handleSerializedKey(keyEvent);
    broadcastPlayerState(true);
  }

  if (window.top === window && typeof window !== 'undefined') {
    const suppressedTopKeys = new Set();

    const isInputFocused = (target) => {
      if (!target || typeof target !== 'object') return false;
      const tag = target.tagName ? target.tagName.toLowerCase() : '';
      return (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target.isContentEditable)
      );
    };

    const findPlayerIframe = () =>
      document.querySelector('#player iframe') ||
      document.querySelector('iframe[src*="megaplay"], iframe[src*="vidtube"], iframe[allow*="fullscreen"]');

    const hasPlayerOnPage = () =>
      Boolean(activeVideo || findPlayerIframe() || document.querySelector('video, #player .play'));

    window.addEventListener(
      'keydown',
      (e) => {
        if (!settings.vlcShortcutsEnabled || activeVideo) return;
        if (!e || e.isTrusted === false || typeof e.key !== 'string') return;
        if (!hasPlayerOnPage()) return;
        if (isInputFocused(e.target) || isInputFocused(document.activeElement)) return;

        const lower = e.key.toLowerCase();
        if (!RELAYED_VLC_KEYS.has(lower)) return;

        suppressedTopKeys.add(lower);
        e.preventDefault();
        e.stopImmediatePropagation();

        if (lower === 'f' && !e.ctrlKey && !e.metaKey) {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          } else {
            const fsTarget = findPlayerIframe() || document.getElementById('player');
            if (fsTarget && fsTarget.requestFullscreen) {
              fsTarget.requestFullscreen().catch(() => {});
            }
          }
          return;
        }

        const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const keyEvent = {
          key: e.key,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          metaKey: e.metaKey
        };

        // Direct 0ms postMessage to player iframe + chrome.runtime relay backup (deduplicated by eventId)
        const playerIframe = findPlayerIframe();
        if (playerIframe && playerIframe.contentWindow) {
          try {
            playerIframe.contentWindow.postMessage(
              { source: 'mugiwara-ext', type: 'MUGIWARA_EXEC_KEY', eventId, keyEvent },
              '*'
            );
          } catch (_) {
            // Ignore postMessage restriction
          }
        }

        safeSendRuntimeMessage({
          type: 'MUGIWARA_RELAY_KEY',
          eventId,
          keyEvent
        });
      },
      true
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (!e || typeof e.key !== 'string') return;
        const lower = e.key.toLowerCase();
        if (suppressedTopKeys.has(lower)) {
          suppressedTopKeys.delete(lower);
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true
    );
  }

  // Backup postMessage listener in top frame AND player iframe
  if (typeof window !== 'undefined') {
    window.addEventListener('message', (event) => {
      const data = event && event.data;
      if (!data || data.source !== 'mugiwara-ext') return;
      if (window.top === window) {
        if (data.type === 'MUGIWARA_NEXT_EPISODE') {
          Navigator.navigateEpisode('next', settings.customNextSelector);
        } else if (data.type === 'MUGIWARA_PREV_EPISODE') {
          Navigator.navigateEpisode('prev', settings.customPrevSelector);
        }
      }
      if (data.type === 'MUGIWARA_EXEC_KEY') {
        executeRelayedKey(data.keyEvent, data.eventId);
      }
    });
  }

  // Listen for relayed messages from background.js (top-frame episode switch & popup controls)
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return false;

      if (message.type === 'MUGIWARA_EXEC_NEXT_EPISODE') {
        const result = Navigator.navigateEpisode('next', settings.customNextSelector);
        sendResponse(result);
        return false;
      }

      if (message.type === 'MUGIWARA_EXEC_PREV_EPISODE') {
        const result = Navigator.navigateEpisode('prev', settings.customPrevSelector);
        sendResponse(result);
        return false;
      }

      if (!activeVideo) return false;

      switch (message.type) {
        case 'MUGIWARA_EXEC_KEY':
          executeRelayedKey(message.keyEvent, message.eventId);
          break;
        case 'MUGIWARA_CMD_PLAY_PAUSE':
          vlcController.playPause();
          break;
        case 'MUGIWARA_CMD_SKIP_INTRO': {
          const skipIntroBtn = Detector.findVisibleSkipButton('intro');
          if (skipIntroBtn) {
            triggerSkipElement(skipIntroBtn);
            break;
          }
          refreshSegments();
          if (cachedSegments.intro) {
            seekPlayer(cachedSegments.intro.end + 0.2);
          } else {
            vlcController.seekDelta(85);
          }
          break;
        }
        case 'MUGIWARA_CMD_SET_SPEED':
          if (typeof message.speed === 'number') {
            vlcController.setSpeed(message.speed);
          }
          break;
        case 'MUGIWARA_CMD_CYCLE_ASPECT':
          vlcController.cycleAspectRatio();
          break;
        case 'MUGIWARA_CMD_CYCLE_CROP':
          vlcController.cycleCrop();
          break;
        case 'MUGIWARA_CMD_NEXT_EP':
          requestEpisodeChange('next', 'popup');
          break;
        case 'MUGIWARA_CMD_PREV_EP':
          requestEpisodeChange('prev', 'popup');
          break;
        default:
          return false;
      }

      broadcastPlayerState(true);
      sendResponse({ ok: true });
      return false;
    });
  }

  async function init() {
    settings = await Settings.getSettings();
    vlcController.updateSettings(settings);

    Settings.onSettingsChanged((updated) => {
      settings = { ...settings, ...updated };
      vlcController.updateSettings(settings);
      refreshSegments();
      tryAutoPlayTopPage();
    });

    scanForVideo();
    observeEpisodeList();

    const observer = new MutationObserver(() => {
      if (!activeVideo || !document.contains(activeVideo)) {
        activeVideo = null;
        scanForVideo();
      } else {
        refreshSegments();
        evaluateAutoSkip();
      }
      observeEpisodeList();
    });

    if (document.documentElement) {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden']
      });
    }

    setInterval(() => {
      scanForVideo();
      observeEpisodeList();
      if (activeVideo) {
        evaluateAutoSkip();
        broadcastPlayerState(false);
      }
    }, 500);
  }

  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
