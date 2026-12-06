'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function createMockElement(opts = {}) {
  const listeners = {};
  return {
    tagName: opts.tagName || 'DIV',
    className: opts.className || '',
    style: opts.style || {},
    children: opts.children || [],
    parentElement: opts.parentElement || null,
    nextElementSibling: opts.nextElementSibling || null,
    previousElementSibling: opts.previousElementSibling || null,
    disabled: Boolean(opts.disabled),
    textContent: opts.textContent || '',
    attrs: opts.attrs || {},
    clicked: false,
    classList: {
      _set: new Set((opts.className || '').split(/\s+/).filter(Boolean)),
      contains(c) { return this._set.has(c); },
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) {
        if (force === true) { this._set.add(c); return true; }
        if (force === false) { this._set.delete(c); return false; }
        if (this._set.has(c)) { this._set.delete(c); return false; }
        this._set.add(c);
        return true;
      }
    },
    getAttribute(name) { return this.attrs[name] || null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); },
    matches(sel) {
      return sel.split(',').some((s) => {
        const clean = s.trim().toLowerCase();
        if (clean.startsWith('.')) return this.classList.contains(clean.slice(1));
        return this.tagName.toLowerCase() === clean;
      });
    },
    closest() { return opts.closestResult || null; },
    querySelector(sel) { return (opts.queryMap && opts.queryMap[sel]) || null; },
    querySelectorAll(sel) { return (opts.queryAllMap && opts.queryAllMap[sel]) || []; },
    getBoundingClientRect() { return opts.rect || { left: 0, width: 100, height: 24 }; },
    addEventListener(ev, fn) {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
    },
    removeEventListener(ev, fn) {
      if (!listeners[ev]) return;
      listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
    },
    remove() {},
    click() { this.clicked = true; }
  };
}

// 1. Validate manifest & referenced files
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));
for (const iconPath of Object.values(manifest.icons)) {
  assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `Missing icon: ${iconPath}`);
}
for (const cs of manifest.content_scripts) {
  assert.equal(cs.all_frames, true);
  for (const file of [...(cs.css || []), ...cs.js]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `Missing content file: ${file}`);
  }
}
for (const war of manifest.web_accessible_resources) {
  for (const res of war.resources) {
    assert.ok(fs.existsSync(path.join(ROOT, res)), `Missing web resource: ${res}`);
  }
}
console.log('[PASS] Manifest v3 & all asset paths verified');

// 2. Test Segment Detector (#FDD253 + .jw-outro)
const Detector = require(path.join(ROOT, 'src/content/segment-detector.js'));
assert.equal(Detector.matchesHighlightColor('background-color: #FDD253;'), true);
assert.equal(Detector.matchesHighlightColor('rgb(253, 210, 83)'), true);
assert.equal(Detector.matchesHighlightColor('rgb(30, 30, 30)'), false);

const outroEl = createMockElement({
  className: 'jw-reset jw-outro',
  style: { position: 'absolute', left: '92.6169%', width: '5.22382%' }
});
const introEl = createMockElement({
  className: 'jw-reset jw-cue',
  style: { position: 'absolute', left: '5%', width: '6.25%', backgroundColor: '#FDD253' }
});
const progressBarEl = createMockElement({
  className: 'jw-progress jw-reset',
  style: { width: '50%', backgroundColor: '#FDD253' }
});

const playerRoot = createMockElement({
  className: 'jwplayer jw-reset',
  queryAllMap: {
    '.jw-outro': [outroEl],
    '.jw-cue': [introEl],
    '.jw-slider-time div': [progressBarEl, introEl, outroEl]
  }
});

const mockVideo = createMockElement({
  tagName: 'VIDEO',
  className: 'jw-video jw-reset',
  closestResult: playerRoot
});
mockVideo.duration = 1440; // 24m episode

const detected = Detector.detectSegments(mockVideo, '#FDD253');
assert.ok(detected.intro, 'Should detect #FDD253 intro segment');
assert.ok(detected.outro, 'Should detect .jw-outro segment');
assert.equal(Math.round(detected.intro.start), 72);
assert.equal(Math.round(detected.intro.end), 162);
assert.ok(Math.abs(detected.outro.start - 1333.68) < 0.2);
assert.ok(Math.abs(detected.outro.end - 1408.9) < 0.2);

// 2b. Test MegaPlay Vidstack (<mega-player intro="0:110" outro="1312:1386">) & #skip-intro/outro-megaplay
const megaRoot = createMockElement({
  tagName: 'MEGA-PLAYER',
  attrs: { intro: '0:110', outro: '1312:1386' }
});
const megaVideo = createMockElement({ tagName: 'VIDEO', closestResult: megaRoot });
megaVideo.duration = 1418;
const megaDetected = Detector.detectSegments(megaVideo, '#FDD253');
assert.equal(megaDetected.intro.start, 0);
assert.equal(megaDetected.intro.end, 110);
assert.equal(megaDetected.outro.start, 1312);
assert.equal(megaDetected.outro.end, 1386);

const skipIntroA = createMockElement({
  tagName: 'A',
  className: 'zbtn zbtn-outline',
  textContent: 'Skip Intro',
  attrs: { id: 'skip-intro-megaplay', href: 'javascript:;' }
});
skipIntroA.id = 'skip-intro-megaplay';
const skipOutroA = createMockElement({
  tagName: 'A',
  className: 'zbtn zbtn-outline',
  textContent: 'Skip Outro',
  attrs: { id: 'skip-outro-megaplay', href: 'javascript:;' }
});
skipOutroA.id = 'skip-outro-megaplay';
global.document = {
  querySelector: () => null,
  querySelectorAll: (sel) => {
    if (sel === '#skip-intro-megaplay') return [skipIntroA];
    if (sel === '#skip-outro-megaplay') return [skipOutroA];
    return [];
  }
};
global.getComputedStyle = () => ({ display: 'inline-block', visibility: 'visible', opacity: '1' });
assert.equal(Detector.findVisibleSkipButton('intro'), skipIntroA);
assert.equal(Detector.findVisibleSkipButton('outro'), skipOutroA);
console.log('[PASS] Segment detector verified (.jw-outro, #FDD253, mega-player, #skip-*-megaplay)');

// 3. Test VLC Controller commands
const Vlc = require(path.join(ROOT, 'src/content/vlc-controller.js'));

global.document = {
  _listeners: {},
  addEventListener(ev, fn) { this._listeners[ev] = fn; },
  removeEventListener(ev) { delete this._listeners[ev]; },
  createElement(tag) { return createMockElement({ tagName: tag.toUpperCase() }); },
  fullscreenElement: null
};
global.getComputedStyle = () => ({ position: 'relative', display: 'block', visibility: 'visible' });

let nextCalled = 0;
let prevCalled = 0;
const vlcVideo = createMockElement({
  tagName: 'VIDEO',
  className: 'jw-video jw-reset',
  closestResult: playerRoot
});
vlcVideo.duration = 1440;
vlcVideo.currentTime = 100;
vlcVideo.volume = 0.5;
vlcVideo.playbackRate = 1.0;
vlcVideo.paused = true;
vlcVideo.muted = false;
vlcVideo.loop = false;
vlcVideo.play = () => { vlcVideo.paused = false; return Promise.resolve(); };
vlcVideo.pause = () => { vlcVideo.paused = true; };

const controller = new Vlc.VlcPlayerController({
  onNextEpisode: () => { nextCalled++; },
  onPrevEpisode: () => { prevCalled++; }
});
controller.attach(vlcVideo);

function sendKey(key, extra = {}) {
  let prevented = false;
  let stopped = false;
  global.document._listeners.keydown({
    key,
    target: createMockElement({ tagName: 'BODY' }),
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; },
    ...extra
  });
  assert.equal(prevented, true, `Key ${key} should call preventDefault`);
  assert.equal(stopped, true, `Key ${key} should call stopImmediatePropagation`);
}

sendKey(' ');
assert.equal(vlcVideo.paused, false);
sendKey('ArrowRight');
assert.equal(vlcVideo.currentTime, 110);
sendKey('ArrowRight', { shiftKey: true });
assert.equal(vlcVideo.currentTime, 113);
sendKey('ArrowRight', { ctrlKey: true });
assert.equal(vlcVideo.currentTime, 173);
sendKey('ArrowLeft', { altKey: true });
assert.equal(vlcVideo.currentTime, 0);
sendKey(']');
assert.equal(vlcVideo.playbackRate, 1.1);
sendKey('Backspace');
assert.equal(vlcVideo.playbackRate, 1);
sendKey('ArrowUp');
assert.equal(vlcVideo.volume, 0.55);
sendKey('m');
assert.equal(vlcVideo.muted, true);
sendKey('a');
assert.equal(vlcVideo.style.aspectRatio, '16 / 9');
sendKey('c');
assert.equal(vlcVideo.style.transform, 'scale(1.15)');
sendKey('l');
assert.equal(vlcVideo.loop, true);
sendKey('e');
assert.equal(vlcVideo.paused, true);
assert.ok(vlcVideo.currentTime > 0);
sendKey('n');
assert.equal(nextCalled, 1);
sendKey('p');
assert.equal(prevCalled, 1);
// Serialized key relay from top frame (e.g. anikoto.cz -> megaplay iframe)
assert.equal(controller.handleSerializedKey({ key: 'ArrowRight', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }), true);
// Synthetic keydown without e.key or with isTrusted: false should not throw or intercept Shift+N
global.document._listeners.keydown({ target: createMockElement({ tagName: 'BODY' }) });
let untrustedPrevented = false;
global.document._listeners.keydown({
  key: 'N',
  shiftKey: true,
  isTrusted: false,
  target: createMockElement({ tagName: 'BODY' }),
  preventDefault() { untrustedPrevented = true; },
  stopImmediatePropagation() {}
});
assert.equal(untrustedPrevented, false, 'Untrusted Shift+N must pass through to site');
assert.equal(playerRoot.children.length, 0, 'Should NOT inject any overlay DOM elements onto player');
controller.detach();
console.log('[PASS] VLC controller commands verified (headless, zero overlays)');

// 4. Test Episode Navigator (.ctrl.forward.next & .episodes list)
const Navigator = require(path.join(ROOT, 'src/content/episode-navigator.js'));
const ctrlNextDiv = createMockElement({ tagName: 'DIV', className: 'ctrl forward next', textContent: ' Next ' });
global.document.body = createMockElement({ tagName: 'BODY' });
global.document.getElementById = () => null;
global.document.querySelectorAll = (sel) => (sel === '.ctrl.forward.next' ? [ctrlNextDiv] : []);
global.document.querySelector = () => null;

const navRes = Navigator.navigateEpisode('next');
assert.equal(navRes.handled, true);
assert.equal(ctrlNextDiv.clicked, true);

const ep125 = createMockElement({ tagName: 'A', className: 'active', attrs: { 'data-num': '125', href: 'https://anikoto.cz/watch/one-piece-odmau/ep-125', enabled: '1' } });
const ep126 = createMockElement({ tagName: 'A', className: '', attrs: { 'data-num': '126', href: 'https://anikoto.cz/watch/one-piece-odmau/ep-126', enabled: '1' } });
const epContainer = createMockElement({
  tagName: 'DIV',
  className: 'episodes number',
  queryAllMap: { 'ul.ep-range a, li a[data-num], li a': [ep125, ep126] }
});
global.document.querySelector = (sel) => (sel === '.episodes' ? epContainer : null);
const nextFromList = Navigator.findInEpisodesContainer('next');
assert.equal(nextFromList, ep126);
console.log('[PASS] Episode navigator verified (.ctrl.forward.next & .episodes list)');
