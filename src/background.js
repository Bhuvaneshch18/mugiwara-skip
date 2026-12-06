'use strict';

importScripts('shared/settings.js');

const DEFAULT_SETTINGS = self.MugiwaraSettings
  ? self.MugiwaraSettings.DEFAULT_SETTINGS
  : {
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
    };

/**
 * In-memory per-tab player telemetry so the popup shows live status
 * even when the JW Player lives inside a cross-origin iframe (e.g. megaplay.buzz).
 */
const tabPlayerState = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (existing) => {
    const merged = { ...DEFAULT_SETTINGS, ...existing };
    chrome.storage.sync.set(merged);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabPlayerState.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    tabPlayerState.delete(tabId);
  }
});

/**
 * Routes messages across frames within a tab and between popup and active tab.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  // Player frame reports live playback & #FDD253 / .jw-outro segment info
  if (message.type === 'MUGIWARA_PLAYER_STATE' && sender.tab && sender.tab.id != null) {
    tabPlayerState.set(sender.tab.id, {
      ...message.payload,
      frameId: sender.frameId,
      updatedAt: Date.now()
    });
    return false;
  }

  // Player iframe asks top frame (anime site) to advance or go back one episode
  if (
    (message.type === 'MUGIWARA_NEXT_EPISODE' || message.type === 'MUGIWARA_PREV_EPISODE') &&
    sender.tab &&
    sender.tab.id != null
  ) {
    const tabId = sender.tab.id;
    const execType =
      message.type === 'MUGIWARA_NEXT_EPISODE'
        ? 'MUGIWARA_EXEC_NEXT_EPISODE'
        : 'MUGIWARA_EXEC_PREV_EPISODE';

    chrome.tabs.sendMessage(
      tabId,
      { type: execType, reason: message.reason || 'auto' },
      { frameId: 0 },
      (topResp) => {
        const hasErr = Boolean(chrome.runtime.lastError);
        if (hasErr || !topResp || !topResp.handled) {
          // Fallback: broadcast to all frames in tab in case next button lives inside embed frame
          chrome.tabs.sendMessage(tabId, { type: execType, reason: message.reason || 'auto' }, () => {
            void chrome.runtime.lastError;
          });
        }
        sendResponse({ relayed: true, topResp: (!hasErr && topResp) ? topResp : null });
      }
    );
    return true;
  }

  // Top frame forwards VLC hotkey to active player iframe when focus is outside iframe
  if (message.type === 'MUGIWARA_RELAY_KEY' && sender.tab && sender.tab.id != null) {
    const tabId = sender.tab.id;
    const cached = tabPlayerState.get(tabId);
    const payload = {
      type: 'MUGIWARA_EXEC_KEY',
      eventId: message.eventId || null,
      keyEvent: message.keyEvent
    };

    if (cached && typeof cached.frameId === 'number' && cached.frameId !== sender.frameId) {
      chrome.tabs.sendMessage(tabId, payload, { frameId: cached.frameId }, () => {
        if (chrome.runtime.lastError) {
          chrome.tabs.sendMessage(tabId, payload, () => {
            void chrome.runtime.lastError;
          });
        }
      });
    } else {
      chrome.tabs.sendMessage(tabId, payload, () => {
        void chrome.runtime.lastError;
      });
    }
    return false;
  }

  // Popup queries active tab's player state
  if (message.type === 'MUGIWARA_GET_ACTIVE_STATE') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs && tabs[0];
      if (!activeTab || activeTab.id == null) {
        sendResponse({ connected: false, state: null });
        return;
      }
      const cached = tabPlayerState.get(activeTab.id) || null;
      const isFresh = cached && Date.now() - cached.updatedAt < 15000;
      sendResponse({
        connected: Boolean(isFresh),
        tabId: activeTab.id,
        url: activeTab.url || '',
        state: isFresh ? cached : null
      });
    });
    return true;
  }

  // Popup dispatches a player/episode command to the active tab
  if (message.type === 'MUGIWARA_POPUP_COMMAND') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs && tabs[0];
      if (!activeTab || activeTab.id == null) {
        sendResponse({ ok: false });
        return;
      }
      const cached = tabPlayerState.get(activeTab.id);
      const targetOpts =
        message.target === 'top'
          ? { frameId: 0 }
          : cached && typeof cached.frameId === 'number'
            ? { frameId: cached.frameId }
            : undefined;

      if (targetOpts) {
        chrome.tabs.sendMessage(activeTab.id, message.command, targetOpts, (resp) => {
          void chrome.runtime.lastError;
          sendResponse({ ok: true, resp: resp || null });
        });
      } else {
        chrome.tabs.sendMessage(activeTab.id, message.command, (resp) => {
          void chrome.runtime.lastError;
          sendResponse({ ok: true, resp: resp || null });
        });
      }
    });
    return true;
  }

  return false;
});
