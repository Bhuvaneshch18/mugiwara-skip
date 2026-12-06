(function (globalScope) {
  'use strict';

  const ASPECT_MODES = [
    { label: 'Default', objectFit: '', aspectRatio: '' },
    { label: '16:9', objectFit: 'fill', aspectRatio: '16 / 9' },
    { label: '4:3', objectFit: 'fill', aspectRatio: '4 / 3' },
    { label: '21:9 Cinema', objectFit: 'cover', aspectRatio: '21 / 9' },
    { label: 'Stretch Fill', objectFit: 'fill', aspectRatio: '' }
  ];

  const CROP_SCALES = [
    { label: '1.0x (Fit)', scale: 1 },
    { label: '1.15x Crop', scale: 1.15 },
    { label: '1.30x Crop', scale: 1.3 },
    { label: '1.50x Zoom', scale: 1.5 }
  ];

  const VLC_SHORTCUTS_LIST = [
    ['Space / K', 'Play / Pause'],
    ['F / DblClick', 'Fullscreen'],
    ['M', 'Mute / Unmute'],
    ['↑ / ↓', 'Volume ±5%'],
    ['← / →', 'Seek ±10s'],
    ['Shift + ←/→', 'Seek ±3s'],
    ['Ctrl + ←/→', 'Seek ±60s'],
    ['Alt + ←/→', 'Seek ±5m'],
    ['[ / ]', 'Speed ±0.1x'],
    ['- / =', 'Speed ±0.25x'],
    ['Backspace / \\', 'Reset Speed 1.0x'],
    ['E', 'Frame Step (+1/24s)'],
    ['A', 'Cycle Aspect Ratio'],
    ['C', 'Cycle Crop / Zoom'],
    ['L', 'Toggle Loop'],
    ['V', 'Cycle Subtitles'],
    ['S', 'Stop (Reset 0:00)'],
    ['N / P', 'Next / Prev Episode'],
    ['Shift + S', 'Snapshot PNG']
  ];

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = (target.tagName || '').toLowerCase();
    return (
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      Boolean(target.isContentEditable)
    );
  }

  /**
   * Headless VLC web player controller — applies commands directly to `<video>`
   * without injecting any DOM overlay elements or seek +10/-10 popups.
   */
  class VlcPlayerController {
    constructor(options = {}) {
      this.video = null;
      this.container = null;
      this.aspectIndex = 0;
      this.cropIndex = 0;
      this.settings = {
        vlcShortcutsEnabled: true,
        ...(options.settings || {})
      };
      this.onNextEpisode = options.onNextEpisode || (() => {});
      this.onPrevEpisode = options.onPrevEpisode || (() => {});
      this.onSeek = options.onSeek || null;

      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._onDblClick = this._handleDblClick.bind(this);
      this._handledKeys = new Set();
      this._attached = false;
    }

    updateSettings(next) {
      this.settings = { ...this.settings, ...next };
    }

    attach(video) {
      if (!video) return;
      if (this.video === video && this._attached) return;

      this.detach();
      this.video = video;
      this.container =
        (typeof video.closest === 'function' && video.closest('.jwplayer')) ||
        video.parentElement ||
        document.body;

      const targetBus = typeof window !== 'undefined' ? window : document;
      targetBus.addEventListener('keydown', this._onKeyDown, true);
      targetBus.addEventListener('keyup', this._onKeyUp, true);
      video.addEventListener('dblclick', this._onDblClick);
      this._attached = true;
    }

    detach() {
      const targetBus = typeof window !== 'undefined' ? window : document;
      targetBus.removeEventListener('keydown', this._onKeyDown, true);
      targetBus.removeEventListener('keyup', this._onKeyUp, true);
      if (this.video) {
        this.video.removeEventListener('dblclick', this._onDblClick);
      }
      this._handledKeys.clear();
      this.video = null;
      this.container = null;
      this._attached = false;
    }

    playPause() {
      if (!this.video) return;
      if (this.video.paused) {
        this.video.play().catch(() => {});
      } else {
        this.video.pause();
      }
    }

    _applySeek(target) {
      if (!this.video || !Number.isFinite(target)) return;
      if (typeof this.onSeek === 'function') {
        this.onSeek(target);
        return;
      }
      if (typeof window !== 'undefined' && typeof window.postMessage === 'function') {
        try {
          window.postMessage(JSON.stringify({ event: 'seek', time: target }), '*');
        } catch (_) {
          // Ignore postMessage failure
        }
      }
      this.video.currentTime = target;
    }

    stopPlayback() {
      if (!this.video) return;
      this.video.pause();
      this._applySeek(0);
    }

    seekDelta(deltaSeconds) {
      if (!this.video || !Number.isFinite(this.video.duration)) return;
      const target = Math.max(0, Math.min(this.video.duration, this.video.currentTime + deltaSeconds));
      this._applySeek(target);
    }

    adjustVolume(delta) {
      if (!this.video) return;
      if (this.video.muted && delta > 0) this.video.muted = false;
      this.video.volume = Math.max(0, Math.min(1, Number((this.video.volume + delta).toFixed(2))));
    }

    toggleMute() {
      if (!this.video) return;
      this.video.muted = !this.video.muted;
    }

    setSpeed(nextRate) {
      if (!this.video) return;
      this.video.playbackRate = Math.max(0.25, Math.min(4.0, Number(nextRate.toFixed(2))));
    }

    adjustSpeed(delta) {
      if (!this.video) return;
      this.setSpeed(this.video.playbackRate + delta);
    }

    frameStep() {
      if (!this.video) return;
      if (!this.video.paused) this.video.pause();
      const step = 1 / 24;
      this.video.currentTime = Math.min(
        this.video.duration || Infinity,
        this.video.currentTime + step
      );
    }

    toggleFullscreen() {
      const jwFsBtn = this.container && this.container.querySelector('.jw-icon-fullscreen');
      if (jwFsBtn) {
        jwFsBtn.click();
        return;
      }
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        const fsTarget = this.container || this.video;
        if (fsTarget && fsTarget.requestFullscreen) {
          fsTarget.requestFullscreen().catch(() => {});
        }
      }
    }

    cycleAspectRatio() {
      if (!this.video) return;
      this.aspectIndex = (this.aspectIndex + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[this.aspectIndex];
      this.video.style.objectFit = mode.objectFit;
      this.video.style.aspectRatio = mode.aspectRatio;
    }

    cycleCrop() {
      if (!this.video) return;
      this.cropIndex = (this.cropIndex + 1) % CROP_SCALES.length;
      const crop = CROP_SCALES[this.cropIndex];
      this.video.style.transform = crop.scale === 1 ? '' : `scale(${crop.scale})`;
    }

    toggleLoop() {
      if (!this.video) return;
      this.video.loop = !this.video.loop;
    }

    cycleSubtitles() {
      if (!this.video) return;
      const tracks = this.video.textTracks;
      if (tracks && tracks.length > 0) {
        let activeIdx = -1;
        for (let i = 0; i < tracks.length; i++) {
          if (tracks[i].mode === 'showing') {
            activeIdx = i;
            tracks[i].mode = 'disabled';
          }
        }
        const nextIdx = activeIdx + 1;
        if (nextIdx < tracks.length) {
          tracks[nextIdx].mode = 'showing';
        }
        return;
      }
      const ccBtn = this.container && this.container.querySelector('.jw-icon-cc');
      if (ccBtn) ccBtn.click();
    }

    takeSnapshot() {
      if (!this.video || !this.video.videoWidth) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = this.video.videoWidth;
        canvas.height = this.video.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `mugiwara-snap-${Math.floor(this.video.currentTime)}s.png`;
        a.click();
      } catch (_) {
        // Cross-origin DRM/MSE streams block canvas export
      }
    }

    _handleDblClick(e) {
      if (!this.settings.vlcShortcutsEnabled) return;
      e.preventDefault();
      this.toggleFullscreen();
    }

    handleSerializedKey(keyEvent) {
      if (!this.video || !this.settings.vlcShortcutsEnabled || !keyEvent) return false;
      return this._dispatchKey(keyEvent);
    }

    _handleKeyDown(e) {
      if (!this.video || !this.settings.vlcShortcutsEnabled) return;
      if (!e || e.isTrusted === false || typeof e.key !== 'string') return;
      if (isEditableTarget(e.target)) return;

      const handled = this._dispatchKey({
        key: e.key,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey
      });

      if (handled) {
        this._handledKeys.add(e.key.toLowerCase());
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }

    _handleKeyUp(e) {
      if (!e || typeof e.key !== 'string') return;
      const lower = e.key.toLowerCase();
      if (this._handledKeys.has(lower)) {
        this._handledKeys.delete(lower);
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }

    _dispatchKey(e) {
      const key = e.key;
      if (typeof key !== 'string') return false;
      const lower = key.toLowerCase();
      let handled = true;

      if (key === ' ' || lower === 'k') {
        this.playPause();
      } else if (lower === 'f' && !e.ctrlKey && !e.metaKey) {
        this.toggleFullscreen();
      } else if (lower === 'm' && !e.ctrlKey && !e.metaKey) {
        this.toggleMute();
      } else if (key === 'ArrowUp') {
        this.adjustVolume(0.05);
      } else if (key === 'ArrowDown') {
        this.adjustVolume(-0.05);
      } else if (key === 'ArrowLeft') {
        const delta = e.altKey ? -300 : e.ctrlKey ? -60 : e.shiftKey ? -3 : -10;
        this.seekDelta(delta);
      } else if (key === 'ArrowRight') {
        const delta = e.altKey ? 300 : e.ctrlKey ? 60 : e.shiftKey ? 3 : 10;
        this.seekDelta(delta);
      } else if (key === '[' || key === '{') {
        this.adjustSpeed(-0.1);
      } else if (key === ']' || key === '}') {
        this.adjustSpeed(0.1);
      } else if (key === '-' || key === '_') {
        this.adjustSpeed(-0.25);
      } else if (key === '=' || key === '+') {
        this.adjustSpeed(0.25);
      } else if (key === 'Backspace' || key === '\\') {
        this.setSpeed(1.0);
      } else if (lower === 'e' && !e.ctrlKey && !e.metaKey) {
        this.frameStep();
      } else if (lower === 's' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        this.takeSnapshot();
      } else if (lower === 's' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        this.stopPlayback();
      } else if (lower === 'a' && !e.ctrlKey && !e.metaKey) {
        this.cycleAspectRatio();
      } else if (lower === 'c' && !e.ctrlKey && !e.metaKey) {
        this.cycleCrop();
      } else if (lower === 'l' && !e.ctrlKey && !e.metaKey) {
        this.toggleLoop();
      } else if (lower === 'v' && !e.ctrlKey && !e.metaKey) {
        this.cycleSubtitles();
      } else if (lower === 'n' && !e.ctrlKey && !e.metaKey) {
        this.onNextEpisode('hotkey');
      } else if (lower === 'p' && !e.ctrlKey && !e.metaKey) {
        this.onPrevEpisode('hotkey');
      } else {
        handled = false;
      }

      return handled;
    }
  }

  const api = {
    ASPECT_MODES,
    CROP_SCALES,
    VLC_SHORTCUTS_LIST,
    formatTime,
    VlcPlayerController
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.MugiwaraVlcController = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
