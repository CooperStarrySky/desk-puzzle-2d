/* ════════════════════════════════════════════════════════════════════
 * state.js — shared mutable singletons, DOM element cache, settings,
 * layout, persistence, and small pure utilities.
 *
 * Imports: engine.js (BOX_COUNT, SLOT_COUNT for cacheEls).
 * ════════════════════════════════════════════════════════════════════ */

import { BOX_COUNT, SLOT_COUNT } from './engine.js';
import { firstResultFromSave } from './stats-core.js';

/* ── Save / storage keys ─────────────────────────────────────────── */

export var SAVE_PREFIX = 'dp2d:';
export var SETTINGS_KEY = SAVE_PREFIX + 'settings';
export var LAYOUT_KEY = SAVE_PREFIX + 'layout';
export var EDITOR_DRAFT_KEY = SAVE_PREFIX + 'editor-draft';
/* v3 namespace: earlier layouts' saves must never half-restore here. */
export var SAVE_NS = SAVE_PREFIX + 'save3:';
export var LEGACY_SAVE_NS = [SAVE_PREFIX + 'save:', SAVE_PREFIX + 'save2:'];

/* Asset version — reads from the main.js module's script tag in the
   document, falling back to Date.now() if absent. document.currentScript
   is null inside modules, so we query the tag instead. */
export var ASSET_VERSION = (function () {
  var tag = document.querySelector('script[type="module"][src*="main.js"]');
  var src = tag && tag.src;
  var m = src && /[?&]v=([^&]+)/.exec(src);
  return m ? m[1] : String(Date.now());
})();

export function versioned(url) { return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'v=' + ASSET_VERSION; }

/* ── Layout defaults ─────────────────────────────────────────────── */

export var LAYOUT_DEFAULTS = {
  scope: { fx: 0.015, fy: 0.03 },
  lightbox: { w: 220, h: 240 },
  scatter: { lo: 0.36, hi: 0.92 },
  pieceScale: { sticky: 1.25, paper: 1.6, slide: 1.2, film: 1.45, photo: 1.75, rx: 1.35 },
  scopePanel: { w: 452, h: 322 },
};

/* ── Element cache singletons ────────────────────────────────────── */

export var els = {};
export var trayEls = [];
export var trayHeaderEls = [];
export var slotEls = [];
export var lockBtnEls = [];

/* ── Master state object ─────────────────────────────────────────── */

export var state = {
  settings: { casual: false, sound: true, theme: 'system', shareStats: true },
  game: null,
  pieceEls: {},
  desk: null,
  drag: null,
  toastTimer: null,
  scopeSources: {},
  layout: null,
  layoutMode: false,
  layoutDrag: null,
  textures: null,
  textureAspect: null,
  editorDraft: null,
  filmLightTimer: null,
  activeMachines: null,
  slideLetters: null,
  previewMode: false,
  editorMode: false,
  previewV: null,
  /* Viewport health tip runtime state — must be shared so ui-play, ui-menu
     and main can all read/write without cross-module let binding issues. */
  viewportTipShownThisLoad: false,
  viewportTipAutoHideTimer: null,
  viewportTipResizeTimer: null,
};

/* ── Small utilities ─────────────────────────────────────────────── */

export function toCamel(id) {
  return id.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
}

export function hashString(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Deterministic PRNG — seeds the initial scatter per puzzle id. */
export function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

export function itemById(id) {
  return state.game.puzzle.items.find(function (i) { return i.id === id; });
}

/** Is this machine part of the current puzzle? */
export function hasMachine(m) {
  return !state.activeMachines || state.activeMachines.indexOf(m) !== -1;
}

/** A rect no point is ever inside — stands in for absent machines. */
export var NEVER_RECT = { left: -9, top: -9, right: -9, bottom: -9, width: 0, height: 0, cx: -9, cy: -9 };

export function fallbackColor(id) {
  var hue = hashString(id) % 60;
  return 'hsl(' + (20 + hue) + ' 65% 78%)';
}

export function downloadJson(filename, data) {
  var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
}

/* ── Element cache ───────────────────────────────────────────────── */

export function cacheEls() {
  [
    'screen-menu', 'screen-play', 'screen-error', 'screen-editor', 'live-region', 'toast',
    'menu-title', 'btn-play-featured', 'featured-mini', 'featured-date', 'puzzle-count',
    'btn-menu-help', 'btn-menu-theme',
    'btn-play-today', 'puzzle-grid', 'toggle-casual', 'toggle-sound',
    'puzzle-title', 'puzzle-date', 'mistake-tracker', 'btn-shuffle', 'btn-help', 'btn-hints', 'hints-panel', 'btn-menu',
    'play-area', 'wall-area', 'xray-rack', 'xray-rail', 'desk-surface', 'piece-layer', 'trays',
    'machine-scope', 'scope-stage', 'machine-lightbox', 'lightbox-screen',
    'scope-panel', 'scope-display-wrap', 'scope-canvas', 'tray-hud',
    'btn-reset', 'btn-see-results',
    'btn-settings', 'settings-panel',
    'btn-close-settings',
    'overlay-help', 'btn-close-help',
    'overlay-results', 'results-title', 'results-sub', 'results-hints', 'results-groups',
    'results-eyebrow', 'results-credit', 'results-stamp', 'results-found', 'results-hints-k', 'results-path', 'results-path-block', 'results-hints-sub', 'results-me',
    'btn-share', 'btn-copy-anki', 'btn-results-stats', 'btn-menu-stats', 'overlay-stats', 'stats-body',
    'btn-close-stats', 'overlay-menu-settings', 'btn-close-menu-settings', 'btn-notice-settings', 'btn-play-again', 'btn-back-menu', 'share-fallback',
    'error-message', 'btn-error-menu', 'layout-panel', 'reveal-note',
  ].forEach(function (id) {
    els[toCamel(id)] = document.getElementById(id);
  });

  for (var b = 0; b < BOX_COUNT; b++) {
    trayEls[b] = document.getElementById('tray-' + b);
    trayHeaderEls[b] = document.getElementById('tray-header-' + b);
    lockBtnEls[b] = trayEls[b].querySelector('[data-lock]');
    slotEls[b] = [];
    for (var s = 0; s < SLOT_COUNT; s++) {
      slotEls[b][s] = trayEls[b].querySelector('[data-box="' + b + '"][data-slot="' + s + '"]');
    }
  }
}

/* ── Settings ────────────────────────────────────────────────────── */

export function loadSettings() {
  try {
    var raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      state.settings.casual = !!parsed.casual;
      state.settings.sound = parsed.sound !== false;
      state.settings.shareStats = parsed.shareStats !== false;
      if (parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system') state.settings.theme = parsed.theme;
    }
  } catch (e) { /* corrupt settings — use defaults */ }
}

export function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch (e) { /* storage unavailable */ }
}

/* ── Theme ───────────────────────────────────────────────────────── */

export var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function applyTheme() {
  var mode = state.settings.theme;
  var dark = mode === 'dark' || (mode === 'system' && darkQuery && darkQuery.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}

export function setTheme(mode) {
  state.settings.theme = mode;
  saveSettings();
  applyTheme();
}

export function syncSettingsUi() {
  if (els.toggleCasual) els.toggleCasual.checked = state.settings.casual;
  if (els.toggleSound) els.toggleSound.checked = state.settings.sound;
  document.querySelectorAll('input[data-setting="shareStats"]').forEach(function (c) {
    c.checked = state.settings.shareStats !== false;
  });
  document.querySelectorAll('input[name="theme"]').forEach(function (r) {
    r.checked = r.value === state.settings.theme;
  });
}

/* ── Layout ──────────────────────────────────────────────────────── */

export var LAYOUT_MERGE_KEYS = ['scope', 'lightbox', 'scatter', 'pieceScale', 'scopePanel'];

export function mergeLayoutLayer(base, layer) {
  if (!layer || typeof layer !== 'object') return;
  LAYOUT_MERGE_KEYS.forEach(function (k) {
    if (layer[k] && typeof layer[k] === 'object') Object.assign(base[k], layer[k]);
  });
  if (layer.sound) base.sound = layer.sound;
}

export function loadLayout() {
  var base = JSON.parse(JSON.stringify(LAYOUT_DEFAULTS));
  return fetch(versioned('layout.json'))
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (fileLayout) {
      mergeLayoutLayer(base, fileLayout);
      try {
        var raw = localStorage.getItem(LAYOUT_KEY);
        if (raw) mergeLayoutLayer(base, JSON.parse(raw));
      } catch (e) { /* malformed override — file/defaults stand */ }
      state.layout = base;
    });
}

/** Persist layout.json to localStorage. Callers in editor.js must update
 *  state.layout.sound = collectSoundLayer() themselves before calling this
 *  when they want sound overrides saved (avoids importing audio.js here). */
export function persistLayout() {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout)); } catch (e) { /* ignore */ }
}

export function applyLayout() {
  var L = state.layout;
  var root = document.documentElement;
  els.machineScope.style.left = (L.scope.fx * 100) + '%';
  els.machineScope.style.top = (L.scope.fy * 100) + '%';
  els.machineScope.style.right = 'auto';
  els.lightboxScreen.style.width = L.lightbox.w + 'px';
  els.lightboxScreen.style.height = L.lightbox.h + 'px';
  Object.keys(L.pieceScale).forEach(function (t) {
    root.style.setProperty('--scale-' + t, String(L.pieceScale[t]));
  });
}

/* ── Game persistence ────────────────────────────────────────────── */

export function saveKey(puzzleId) { return SAVE_NS + puzzleId; }

/* First finish is permanent: the first win/loss of each puzzle is stored
   once under its own key and never overwritten (Play again / Reset only
   clear the save). Stats read it; the server stats step will send it. */
export var FIRST_NS = SAVE_PREFIX + 'first:';
export function getFirstResult(puzzleId) {
  try {
    var raw = localStorage.getItem(FIRST_NS + puzzleId);
    var rec = raw ? JSON.parse(raw) : null;
    return rec && typeof rec === 'object' ? rec : null;
  } catch (e) { return null; }
}
/* Called once with (puzzleId, record) right after a first finish is stored;
   stats-remote.js uses it to send class stats. Set by setFirstFinishHook. */
var firstFinishHook = null;
export function setFirstFinishHook(fn) { firstFinishHook = typeof fn === 'function' ? fn : null; }
/* The hook only fires for a finish this page saw happen: the game was
   persisted while still 'playing', then finished. Opening a game that was
   already finished (e.g. one finished before first-result records or class
   stats existed) stores the local record but never sends it. */
var livePlaying = {}; // puzzleId -> true once persisted in phase 'playing' on this page
export function resetLiveFinishTracking() { livePlaying = {}; } // tests
function recordFirstResult(puzzleId, snap, puzzle) {
  if (getFirstResult(puzzleId)) return; // already recorded: never overwrite
  var rec = firstResultFromSave(snap, new Date().toISOString(), puzzle);
  if (!rec) return;
  try { localStorage.setItem(FIRST_NS + puzzleId, JSON.stringify(rec)); } catch (e) { return; /* storage full/unavailable */ }
  if (!livePlaying[puzzleId]) return; // finished before this page: keep it local only
  if (firstFinishHook) { try { firstFinishHook(puzzleId, rec); } catch (e) { /* never break the game */ } }
}

export function persistGame() {
  if (!state.game || !state.desk || state.previewMode) return;
  var snap = state.game.snapshot();
  // Sticky casual: once casual is on during a live game, the game stays
  // casual for stats even if it is switched off again before the end.
  state.desk.everCasual = !!state.desk.everCasual || (!!state.settings.casual && snap.phase === 'playing');
  snap.desk = state.desk;
  snap.casual = !!state.settings.casual;
  try {
    localStorage.setItem(saveKey(state.game.puzzle.id), JSON.stringify(snap));
  } catch (e) { /* storage full/unavailable */ }
  if (snap.phase === 'playing') livePlaying[state.game.puzzle.id] = true;
  if (snap.phase === 'won' || snap.phase === 'lost') recordFirstResult(state.game.puzzle.id, snap, state.game.puzzle);
}

export function loadSavedGame(puzzleId) {
  try {
    var raw = localStorage.getItem(saveKey(puzzleId));
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

/* ── Desk state helpers ──────────────────────────────────────────── */

export function scatterSpot(rng) {
  var sc = state.layout.scatter;
  var spot;
  // The microscope stage sits at the desk's top-left corner: re-roll spots
  // that would bury it (a few tries, so a tiny scatter range still ends).
  for (var i = 0; i < 6; i++) {
    spot = { fx: 0.08 + 0.84 * rng(), fy: sc.lo + (sc.hi - sc.lo) * rng() };
    if (spot.fx > 0.22 || spot.fy > 0.6) break;
  }
  return spot;
}

/* n spread-out spots: one per cell of a jittered grid across the scatter
   band, cells shuffled, so pieces cover the whole table instead of bunching
   wherever the random numbers happen to cluster. Skips the stage corner. */
export function scatterSpots(n, rng) {
  var sc = state.layout.scatter;
  var cols = Math.max(1, Math.ceil(Math.sqrt(n * 2.6))), rows = Math.max(1, Math.ceil(n / cols) + 1);
  var cw = 0.84 / cols, ch = (sc.hi - sc.lo) / rows, cells = [];
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var cx = 0.08 + cw * (c + 0.5), cy = sc.lo + ch * (r + 0.5);
      if (cx < 0.22 && cy < 0.6) continue; // the microscope stage corner
      cells.push({ fx: cx, fy: cy });
    }
  }
  for (var i = cells.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), t = cells[i]; cells[i] = cells[j]; cells[j] = t; }
  var out = [];
  for (var k = 0; k < n; k++) {
    var cell = cells[k];
    out.push(cell ? { fx: cell.fx + (rng() - 0.5) * cw * 0.7, fy: cell.fy + (rng() - 0.5) * ch * 0.7 } : scatterSpot(rng));
  }
  return out;
}

export function freshDeskState(puzzle) {
  var rng = mulberry32(hashString(puzzle.id));
  var desk = { pos: {}, rot: {}, z: {}, zTop: 0, scope: null, labels: {}, hintsUsed: 0,
               hints: { labels: false, seeds: false, category: false, revealedGroupId: null, pinned: {} } };
  var filmIndex = 0;
  var spots = scatterSpots(puzzle.items.filter(function (i) { return i.zone !== 'tubes'; }).length, rng), spot = 0;
  puzzle.items.forEach(function (item) {
    if (item.zone === 'tubes') {
      // The light box is at the rail's left end: films start from the right.
      desk.pos[item.id] = { fx: 0.88 - (filmIndex++ * 0.16), fy: 0.5 };
    } else {
      desk.pos[item.id] = spots[spot++];
    }
    desk.rot[item.id] = item.zone === 'tubes' ? 0 : -15 + 30 * rng();
    desk.z[item.id] = ++desk.zTop;
  });
  return desk;
}
