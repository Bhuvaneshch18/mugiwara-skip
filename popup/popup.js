(function () {
  'use strict';

  const Settings = window.MugiwaraSettings;

  function formatShortTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '--';
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function sendPopupCommand(command, target = 'player') {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    try {
      chrome.runtime.sendMessage(
        {
          type: 'MUGIWARA_POPUP_COMMAND',
          target,
          command
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch (_) {
      // Ignore closed channel
    }
  }

  function setupTabs() {
    const buttons = document.querySelectorAll('.tab-btn');
    const panels = document.querySelectorAll('.tab-panel');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        buttons.forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        panels.forEach((p) => {
          p.classList.toggle('is-active', p.id === `tab-${target}`);
        });
      });
    });
  }

  function syncSealButtons(current) {
    document.querySelectorAll('.seal-btn[data-setting]').forEach((btn) => {
      const key = btn.getAttribute('data-setting');
      const active = Boolean(current[key]);
      btn.setAttribute('aria-checked', String(active));
      const label = btn.querySelector('.crest-label');
      if (label) label.textContent = active ? 'ON' : 'OFF';
    });
  }

  function syncTuneControls(current) {
    const colorInput = document.getElementById('input-color');
    const swatch = document.getElementById('color-swatch');
    const nextSelInput = document.getElementById('input-next-sel');

    if (colorInput && swatch) {
      colorInput.value = current.skipSegmentColor || '#FDD253';
      swatch.style.background = colorInput.value;
    }
    if (nextSelInput) {
      nextSelInput.value = current.customNextSelector || '';
    }
    const leadVal = Number(current.outroLeadSeconds ?? 0.5);
    document.querySelectorAll('.lead-pill').forEach((pill) => {
      pill.classList.toggle('is-selected', Number(pill.getAttribute('data-lead')) === leadVal);
    });
  }

  function refreshLivePlayerState() {
    if (!chrome || !chrome.runtime) return;
    chrome.runtime.sendMessage({ type: 'MUGIWARA_GET_ACTIVE_STATE' }, (resp) => {
      if (chrome.runtime.lastError || !resp) return;
      const pill = document.getElementById('player-pill');
      const pillText = document.getElementById('player-pill-text');
      const introEl = document.getElementById('seg-intro');
      const outroEl = document.getElementById('seg-outro');
      const speedEl = document.getElementById('seg-speed');

      if (resp.connected && resp.state) {
        pill.classList.add('is-live');
        pill.classList.remove('is-idle');
        pillText.textContent = resp.state.isJwPlayer ? 'JW Linked' : 'Video Linked';
        introEl.textContent = resp.state.intro
          ? `${formatShortTime(resp.state.intro.start)}-${formatShortTime(resp.state.intro.end)}`
          : '--';
        outroEl.textContent = resp.state.outro
          ? `${formatShortTime(resp.state.outro.start)}-${formatShortTime(resp.state.outro.end)}`
          : '--';
        const rate = Number(resp.state.playbackRate || 1);
        speedEl.textContent = `${rate.toFixed(2).replace(/\.00$/, '.0')}×`;
        document.querySelectorAll('.mini-pill[data-speed]').forEach((p) => {
          p.classList.toggle('is-active', Math.abs(Number(p.getAttribute('data-speed')) - rate) < 0.05);
        });
      } else {
        pill.classList.remove('is-live');
        pill.classList.add('is-idle');
        pillText.textContent = 'Standby';
        introEl.textContent = '--';
        outroEl.textContent = '--';
        speedEl.textContent = '1.0×';
        document.querySelectorAll('.mini-pill[data-speed]').forEach((p) => {
          p.classList.remove('is-active');
        });
      }
    });
  }

  async function init() {
    setupTabs();

    let current = await Settings.getSettings();
    syncSealButtons(current);
    syncTuneControls(current);

    document.querySelectorAll('.seal-btn[data-setting]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-setting');
        const nextVal = !current[key];
        current[key] = nextVal;
        syncSealButtons(current);
        await Settings.saveSettings({ [key]: nextVal });
      });
    });

    document.getElementById('btn-prev-ep')?.addEventListener('click', () => {
      sendPopupCommand({ type: 'MUGIWARA_CMD_PREV_EP' });
    });
    document.getElementById('btn-play-pause')?.addEventListener('click', () => {
      sendPopupCommand({ type: 'MUGIWARA_CMD_PLAY_PAUSE' });
    });
    document.getElementById('btn-skip-intro')?.addEventListener('click', () => {
      sendPopupCommand({ type: 'MUGIWARA_CMD_SKIP_INTRO' });
    });
    document.getElementById('btn-next-ep')?.addEventListener('click', () => {
      sendPopupCommand({ type: 'MUGIWARA_CMD_NEXT_EP' });
    });
    document.getElementById('btn-aspect')?.addEventListener('click', () => {
      sendPopupCommand({ type: 'MUGIWARA_CMD_CYCLE_ASPECT' });
    });

    document.querySelectorAll('.mini-pill[data-speed]').forEach((pill) => {
      pill.addEventListener('click', () => {
        const speed = Number(pill.getAttribute('data-speed'));
        sendPopupCommand({ type: 'MUGIWARA_CMD_SET_SPEED', speed });
        setTimeout(refreshLivePlayerState, 180);
      });
    });

    const colorInput = document.getElementById('input-color');
    const swatch = document.getElementById('color-swatch');
    colorInput?.addEventListener('input', () => {
      if (swatch && /^#[0-9a-fA-F]{3,6}$/.test(colorInput.value.trim())) {
        swatch.style.background = colorInput.value.trim();
      }
    });

    let selectedLead = Number(current.outroLeadSeconds ?? 0.5);
    document.querySelectorAll('.lead-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        selectedLead = Number(pill.getAttribute('data-lead'));
        document.querySelectorAll('.lead-pill').forEach((p) => {
          p.classList.toggle('is-selected', p === pill);
        });
      });
    });

    document.getElementById('btn-save-tune')?.addEventListener('click', async () => {
      const hex = (colorInput?.value || '#FDD253').trim();
      const validHex = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : '#FDD253';
      const customNextSelector = (document.getElementById('input-next-sel')?.value || '').trim();

      const update = {
        skipSegmentColor: validHex,
        outroLeadSeconds: selectedLead,
        customNextSelector
      };
      current = { ...current, ...update };
      await Settings.saveSettings(update);
      syncTuneControls(current);

      const statusEl = document.getElementById('tune-status');
      if (statusEl) {
        statusEl.textContent = 'Saved to Straw Hat Log Pose';
        setTimeout(() => {
          statusEl.textContent = '';
        }, 1800);
      }
    });

    refreshLivePlayerState();
    setInterval(refreshLivePlayerState, 1500);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
