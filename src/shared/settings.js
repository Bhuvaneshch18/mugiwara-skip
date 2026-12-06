(function (globalScope) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    autoPlay: true,
    autoSkipIntro: true,
    autoNextBeforeOutro: true,
    skipOutroToEnd: false,
    outroLeadSeconds: 0.5,
    skipSegmentColor: '#FDD253',
    vlcShortcutsEnabled: true,
    autoSkipCooldownMs: 4000,
    customNextSelector: '',
    customPrevSelector: ''
  });

  /**
   * Reads extension settings merged with defaults.
   * Falls back cleanly if chrome.storage is unavailable in tests.
   */
  function getSettings() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
        resolve({ ...DEFAULT_SETTINGS });
        return;
      }
      chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({ ...DEFAULT_SETTINGS });
          return;
        }
        resolve({ ...DEFAULT_SETTINGS, ...items });
      });
    });
  }

  /**
   * Persists partial settings updates to chrome.storage.sync.
   */
  function saveSettings(partial) {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
        resolve(partial);
        return;
      }
      chrome.storage.sync.set(partial, () => {
        resolve(partial);
      });
    });
  }

  /**
   * Subscribes to settings updates from popup or other frames.
   */
  function onSettingsChanged(callback) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return () => {};
    }
    const listener = (changes, areaName) => {
      if (areaName !== 'sync') return;
      const updated = {};
      for (const [key, diff] of Object.entries(changes)) {
        if (key in DEFAULT_SETTINGS) {
          updated[key] = diff.newValue;
        }
      }
      if (Object.keys(updated).length > 0) {
        callback(updated);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  const api = {
    DEFAULT_SETTINGS,
    getSettings,
    saveSettings,
    onSettingsChanged
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    globalScope.MugiwaraSettings = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
