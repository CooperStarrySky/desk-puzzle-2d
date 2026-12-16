/* ════════════════════════════════════════════════════════════════════
 * ui-play.js — DOM play layer: pieces, machines, dragging, hints,
 * results, announcer/toast, viewport tip, screen helpers.
 *
 * Imports: engine.js, state.js, audio.js, textures.js.
 * ════════════════════════════════════════════════════════════════════ */

import {
  MAX_MISTAKES, GROUP_SIZE, BOX_COUNT, SLOT_COUNT,
  TIER_EMOJI, PIECE_KIND_NAMES, ALL_MACHINES, groupOfItem,
} from './engine.js';

import {
  state, els, trayEls, trayHeaderEls, slotEls, lockBtnEls,
  hashString, mulberry32, clamp, itemById, hasMachine, NEVER_RECT,
  fallbackColor, downloadJson, persistGame, scatterSpots,
} from './state.js';

import { playSound, pieceSound, audio, uiAudioCtx, glassClink } from './audio.js';

import { TEXTURE_VARS, TEXTURE_VARIANTS, pickSkinTexVar } from './textures.js';
import { renderResultsClass, hideResultsClass } from './stats-class-ui.js';

/* ── DOM-layer piece constants ───────────────────────────────────── */
var PIECE_CLASS = {
  corkboard: 'piece-sticky',
  folder: 'piece-paper',
  rack: 'piece-slide',
  tubes: 'piece-film',
  photo: 'piece-photo',
  rx: 'piece-rx',
};

var PIECE_NOUN = {
  corkboard: 'sticky note',
  folder: 'paper sheet',
  rack: 'microscope slide',
  tubes: 'X-ray film',
  photo: 'photograph',
  rx: 'prescription script',
};

/* Paper-ish kinds share sounds and the seeded visual-variety system. */
/* Photo is deliberately NOT here: it renders its own pure-CSS Polaroid
   frame + window so the clue image lines up exactly inside the borders,
   and it takes no corner-fold, tape, or seeded flip. */
var PAPER_FAMILY = { corkboard: 1, folder: 1, rx: 1 };

var TRAY_NAMES = ['tray A', 'tray B', 'tray C', 'tray D'];

var LABEL_FIT_ZONES = {
  corkboard: { sel: '.piece-label', maxLines: 3 },
  folder:    { sel: '.piece-label', maxLines: 4 },
  deskCards: { sel: '.piece-label', maxLines: 3 },
  rx:        { sel: '.rx-line', maxLines: 3 },
  photo:     { sel: '.photo-caption', maxLines: 2 },
};
var LABEL_FIT_MIN_PX = 9.5;   // never shrink a clue below this — stays legible
var LABEL_FIT_STEP = 0.05;    // scale decrement per fit iteration
var LABEL_FIT_TOLERANCE = 1.06; // 6% slack before a line count "counts" as overflow


var RICH_TAGS = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, BR: 1, SUB: 1, SUP: 1 };

/* module-level debounce timer for inline results editing */
var resultsEditTimer = null;

/* ── Announcer + toast ───────────────────────────────────────────── */

export function announce(text) {
  els.liveRegion.textContent = '';
  window.requestAnimationFrame(function () { els.liveRegion.textContent = text; });
}

export function toast(text) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = text;
  els.toast.hidden = false;
  requestAnimationFrame(function () { els.toast.classList.add('show'); });
  state.toastTimer = setTimeout(function () {
    els.toast.classList.remove('show');
    setTimeout(function () { els.toast.hidden = true; }, 260);
  }, 2200);
}

/* ── Viewport health tip ─────────────────────────────────────────── */

export function dismissViewportTip() {
  clearTimeout(state.viewportTipAutoHideTimer);
  var tip = document.getElementById('viewport-tip');
  if (!tip) return;
  tip.classList.remove('tip-visible');
  setTimeout(function () { tip.hidden = true; }, 260);
}

export function showViewportTip() {
  if (state.viewportTipShownThisLoad) return;
  state.viewportTipShownThisLoad = true;
  var tip = document.getElementById('viewport-tip');
  if (!tip) return;
  tip.hidden = false;
  requestAnimationFrame(function () { tip.classList.add('tip-visible'); });
  state.viewportTipAutoHideTimer = setTimeout(dismissViewportTip, 15000);
}

/**
 * Checks whether the play-screen layout is under stress and shows the
 * viewport health tip (at most once per page load).
 *
 * Detection strategy:
 *   1. Skip genuine phones/tablets (coarse pointer + small screen — the
 *      responsive breakpoints already handle those).
 *   2. Horizontal document overflow: assets spilling outside the viewport.
 *   3. Viewport height < 500px or width < 640px on fine-pointer devices:
 *      below these values the desk + trays + header start colliding even
 *      after the responsive tweaks at 760/480px. (640px is the point the
 *      editor-drawer media query fires; 500px gives the wall area ~260px,
 *      header ~50px, and tray HUD ~120px — tight but possible; below 500px
 *      the three zones genuinely overlap.)
 *   4. Play-header height probe: when the header wraps onto two or more
 *      rows its measured height rises above ~80px (single row ≈ 42-48px;
 *      2× = ~84-96px). This fires whenever the user's window/zoom combo
 *      forces flex-wrap in the header, regardless of which dimension is
 *      the culprit — one cheap getBoundingClientRect call catches it all.
 */
export function checkViewportHealth() {
  // Exclude genuine phones/tablets — responsive breakpoints cover them.
  if (window.matchMedia('(pointer: coarse)').matches
      && Math.min(screen.width, screen.height) <= 820) return;

  // Flag 1: horizontal overflow (zoomed in too far / very narrow window).
  if (document.documentElement.scrollWidth > window.innerWidth + 4) {
    showViewportTip();
    return;
  }

  // Flag 2: viewport dimensions below comfortable desktop minimums.
  if (window.innerHeight < 500 || window.innerWidth < 640) {
    showViewportTip();
    return;
  }

  // Flag 3: play-header has wrapped — a reliable single-element geometry probe.
  var header = document.querySelector('.play-header');
  if (header && header.getBoundingClientRect().height > 80) {
    showViewportTip();
  }
}

/* ── Screen switching ────────────────────────────────────────────── */

export function showScreen(name) {
  ['screenMenu', 'screenPlay', 'screenError', 'screenEditor'].forEach(function (key) {
    if (els[key]) els[key].hidden = key !== name;
  });
}

export function showOverlay(el) { el.hidden = false; }
export function hideOverlay(el) { el.hidden = true; }

var GUIDE_SEEN_KEY = 'dp2d:guide-seen';
function guideSeen() {
  try {
    if (localStorage.getItem(GUIDE_SEEN_KEY)) return true;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i) || '';
      // A save from another game (not the one opening now) or any finish.
      if (k.indexOf('dp2d:first:') === 0) return true;
      if (k.indexOf('dp2d:save3:') === 0 && !(state.game && k === 'dp2d:save3:' + state.game.puzzle.id)) return true;
    }
  } catch (e) { /* storage blocked: show it */ }
  return false;
}

/* Results card slides up into view and back down out of it. Clicking outside
   the card (or Esc) slides it away to show the finished desk; the top bar's
   "See results" brings it back. */
var resultsCloseT = 0;
export function openResultsOverlay() {
  var o = els.overlayResults;
  if (!o) return;
  clearTimeout(resultsCloseT);
  o.classList.remove('is-closing');
  showOverlay(o);
  o.classList.remove('is-opening'); void o.offsetWidth; o.classList.add('is-opening');
  resultsCloseT = setTimeout(function () { o.classList.remove('is-opening'); }, 380); // settled
  syncHintsBtn();
}
export function closeResultsOverlay() {
  var o = els.overlayResults;
  if (!o || o.hidden || o.classList.contains('is-closing')) return;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  o.classList.remove('is-opening');
  o.classList.add('is-closing');
  clearTimeout(resultsCloseT);
  resultsCloseT = setTimeout(function () {
    o.classList.remove('is-closing');
    hideOverlay(o);
    syncHintsBtn();
    if (els.btnSeeResults && !els.btnSeeResults.hidden) els.btnSeeResults.focus();
  }, reduce ? 0 : 260);
}

/** Give every new game a short orientation, while leaving editor and preview
    surfaces uncluttered. The primary button receives focus so the modal is
    immediately usable by keyboard. */
export function showClueGuide(force) {
  if (state.previewMode || state.editorMode || state.layoutMode) return;
  if (force === true) { showOverlay(els.overlayHelp); requestAnimationFrame(function () { els.btnCloseHelp.focus(); }); return; }
  // Only a browser's very first game: anyone who has opened or finished a
  // puzzle before already knows. The ? button still opens it any time.
  if (guideSeen()) return;
  try { localStorage.setItem(GUIDE_SEEN_KEY, '1'); } catch (e) { /* ignore */ }
  showOverlay(els.overlayHelp);
  requestAnimationFrame(function () { els.btnCloseHelp.focus(); });
}

export function closeClueGuide() {
  hideOverlay(els.overlayHelp);
  // Opened from the menu's "How to play": hand focus back there.
  if (els.screenMenu && !els.screenMenu.hidden && els.btnMenuHelp) els.btnMenuHelp.focus();
  else if (state.game) els.btnHelp.focus();
}

export function showErrorScreen(message) {
  els.errorMessage.textContent = message;
  showScreen('screenError');
}

/* ── Geometry ────────────────────────────────────────────────────── */

export function rectRel(el) {
  var pr = els.playArea.getBoundingClientRect();
  var r = el.getBoundingClientRect();
  return {
    left: r.left - pr.left,
    top: r.top - pr.top,
    right: r.right - pr.left,
    bottom: r.bottom - pr.top,
    width: r.width,
    height: r.height,
    cx: r.left - pr.left + r.width / 2,
    cy: r.top - pr.top + r.height / 2,
  };
}

export function pointIn(rect, x, y) {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/* ── Pieces: build once per puzzle ───────────────────────────────── */

export function buildPieces() {
  var puzzle = state.game.puzzle;
  els.pieceLayer.innerHTML = '';
  state.pieceEls = {};

  puzzle.items.forEach(function (item) {
    var b = buildPieceEl(item);
    state.pieceEls[item.id] = b;
    els.pieceLayer.appendChild(b);
  });
}

/** One clue's piece, exactly as the desk draws it. The results screen uses it
    too (opts.still: a plain, non-interactive element; opts.letter: the slide's letter). */
export function buildPieceEl(item, opts) {
    opts = opts || {};
    var b = document.createElement(opts.still ? 'div' : 'button');
    b.className = 'piece ' + PIECE_CLASS[item.zone];
    b.dataset.itemId = item.id;
    if (!opts.still) { b.type = 'button'; b.setAttribute('aria-describedby', 'piece-instructions'); }

    // Deterministic per-piece seed: handwriting jitter + visual variety.
    var rng = mulberry32(hashString(item.id));

    if (item.zone === 'corkboard') {
      var color = (item.appearance && item.appearance.color) || fallbackColor(item.id);
      b.style.setProperty('--pc-color', color);
    }

    // Paper-family pieces get a seeded "skin": texture variant, flip,
    // brightness/hue jitter, corner fold, and sometimes a tape strip —
    // so no two pieces read as clones.
    if (PAPER_FAMILY[item.zone]) decoratePaperPiece(b, item, rng);

    if (item.zone === 'rack') {
      // Slide: a faint seeded stain on the clear glass, and an anonymous letter
      // on the frosted end (A, B, C… — an identifier, never the readable clue).
      // The clue itself needs the microscope.
      var glass = document.createElement('span'); // the clear glass area (lift blur + glint live here)
      glass.className = 'slide-glass';
      glass.setAttribute('aria-hidden', 'true');
      var strip = document.createElement('span'); // the bench seen through tilted glass (only while held, non-Chromium)
      strip.className = 'slide-refract-strip';
      var refract = document.createElement('span');
      refract.className = 'slide-refract';
      strip.appendChild(refract);
      glass.appendChild(strip);
      var stain = document.createElement('span');
      stain.className = 'slide-stain';
      setSlideStain(stain.style, item.id, item);
      glass.appendChild(stain);
      b.appendChild(glass);
      var frost = document.createElement('span');
      frost.className = 'piece-frost';
      var letter = document.createElement('span');
      letter.className = 'slide-letter';
      letter.setAttribute('aria-hidden', 'true');
      letter.textContent = opts.letter != null ? opts.letter : ((state.slideLetters || {})[item.id] || '');
      frost.appendChild(letter);
      b.appendChild(frost);
    } else if (item.zone === 'tubes') {
      // X-ray film: lit layer only shows inside the light-box overlap.
      var lit = document.createElement('span');
      lit.className = 'film-lit';
      lit.setAttribute('aria-hidden', 'true');
      if (item.info && item.info.image) {
        lit.classList.add('has-image');
        lit.style.backgroundImage = 'url("' + item.info.image + '")';
      } else {
        var litLabel = document.createElement('span');
        litLabel.className = 'film-lit-label';
        litLabel.textContent = item.label;
        lit.appendChild(litLabel);
      }
      b.appendChild(lit);
      var filmEtch = document.createElement('span');
      filmEtch.className = 'piece-etch';
      filmEtch.setAttribute('aria-hidden', 'true');
      filmEtch.textContent = item.label;
      b.appendChild(filmEtch);
    } else if (item.zone === 'photo') {
      // Photograph: the image IS the clue; without one, a gray "no photo"
      // window with the label written on the bottom border strip.
      var win = document.createElement('span');
      win.className = 'photo-window';
      win.setAttribute('aria-hidden', 'true');
      if (item.info && item.info.image) {
        win.style.backgroundImage = 'url("' + item.info.image + '")';
        win.classList.add('has-image');
      }
      b.appendChild(win);
      if (!(item.info && item.info.image)) {
        var cap = document.createElement('span');
        cap.className = 'piece-label photo-caption';
        cap.textContent = item.label;
        cap.style.setProperty('--ink-rot', (-1.5 + 3 * rng()).toFixed(2) + 'deg');
        cap.style.setProperty('--ink-size', (0.92 + 0.16 * rng()).toFixed(3));
        b.appendChild(cap);
      }
    } else if (item.zone === 'rx') {
      // Prescription: printed ℞ glyph, medication line in handwriting.
      var glyph = document.createElement('span');
      glyph.className = 'rx-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = '℞';
      b.appendChild(glyph);
      var med = document.createElement('span');
      med.className = 'piece-label rx-line';
      med.textContent = item.label;
      med.style.setProperty('--ink-rot', (-2 + 4 * rng()).toFixed(2) + 'deg');
      med.style.setProperty('--ink-size', (0.92 + 0.16 * rng()).toFixed(3));
      b.appendChild(med);
    } else {
      var label = document.createElement('span');
      label.className = 'piece-label';
      label.textContent = item.label;
      label.style.setProperty('--ink-rot', (-2 + 4 * rng()).toFixed(2) + 'deg');
      label.style.setProperty('--ink-size', (0.92 + 0.16 * rng()).toFixed(3));
      b.appendChild(label);
    }
    return b;
}

/* A slide's stain, generated from its id (same every time, different per
   slide): a stain family hue, size, shape, tilt and four nucleus dots, all as
   CSS variables on a few gradients. Almost transparent, like a thin section. */
var STAIN_FAMILIES = [[330, 285], [300, 260], [255, 250], [315, 290], [215, 300]]; // H&E pink, H&E purple, Giemsa, PAS, trichrome
/* The stain matches what the slide shows on the monitor: its colors come from
   the slide's own image (pale glass pixels ignored), a sparse image (a blood
   smear) gets a long thin smear and a dense one a compact section, and a
   faint blurred copy of the image fills the shape. Falls back to the seeded
   stain above if the image can't be read. */
var stainSamples = {};
function sampleStain(url, done) {
  var e = stainSamples[url];
  if (e && e.ready) { done(e.v); return; }
  if (e) { e.waiting.push(done); return; }
  e = stainSamples[url] = { ready: false, v: null, waiting: [done] };
  var img = new Image();
  var finish = function (v) { e.ready = true; e.v = v; e.waiting.forEach(function (f) { f(v); }); e.waiting = []; };
  img.onload = function () { var v = null; try { v = measureStain(img); } catch (x) { /* cross-origin image */ } finish(v); };
  img.onerror = function () { finish(null); };
  img.src = url;
}
function hueOf(r, g, b) {
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  var h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}
function measureStain(img) {
  var W = 48, H = 32, c = document.createElement('canvas');
  c.width = W; c.height = H;
  var ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  var px = ctx.getImageData(0, 0, W, H).data;
  var n = 0, all = [0, 0, 0], dk = [0, 0, 0], nd = 0;
  for (var i = 0; i < px.length; i += 4) {
    var r = px[i], g = px[i + 1], b = px[i + 2];
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), light = (mx + mn) / 510;
    if (light > 0.93 || mx - mn < 12) continue; // bare glass / background
    n++; all[0] += r; all[1] += g; all[2] += b;
    if (light < 0.5) { nd++; dk[0] += r; dk[1] += g; dk[2] += b; }
  }
  if (n < 20) return null;
  var hue = hueOf(all[0] / n, all[1] / n, all[2] / n);
  return { hue: hue, nuc: nd > 5 ? hueOf(dk[0] / nd, dk[1] / nd, dk[2] / nd) : (hue + 330) % 360, cover: n / (W * H) };
}

export function setSlideStain(style, id, item) {
  var r = mulberry32(hashString(id + ':stain'));
  var fam = STAIN_FAMILIES[Math.floor(r() * STAIN_FAMILIES.length)];
  var pct = function (a, b) { return Math.round(a + r() * b) + '%'; };
  style.setProperty('--st-hue', Math.round(fam[0] + (r() - 0.5) * 16));
  style.setProperty('--st-nuc', Math.round(fam[1] + (r() - 0.5) * 12));
  style.setProperty('--st-w', pct(32, 24));
  style.setProperty('--st-h', pct(48, 30));
  style.setProperty('--st-shape', pct(38, 24) + ' ' + pct(40, 20) + ' / ' + pct(38, 24) + ' ' + pct(40, 20));
  style.setProperty('--st-tilt', Math.round((r() - 0.5) * 50) + 'deg');
  style.setProperty('--st-dens', (0.14 + r() * 0.12).toFixed(2));
  ['--st-n1', '--st-n2', '--st-n3', '--st-n4'].forEach(function (k) { style.setProperty(k, pct(20, 60) + ' ' + pct(20, 60)); });
  var url = item && item.scope && item.scope.image;
  if (!url) return;
  sampleStain(url, function (v) {
    if (!v) return;
    style.setProperty('--st-hue', v.hue);
    style.setProperty('--st-nuc', v.nuc);
    style.setProperty('--st-dens', (0.13 + Math.min(v.cover, 0.8) * 0.16).toFixed(2));
    style.setProperty('--st-img', 'url("' + url.replace(/"/g, '%22') + '")');
    if (v.cover < 0.4) {
      // sparse cells: a smear drawn across the glass, feathered at one end
      style.setProperty('--st-w', pct(46, 8)); // stays clear of the label end
      style.setProperty('--st-h', pct(30, 10));
      style.setProperty('--st-shape', '46% 54% 54% 46% / 50% 50% 50% 50%');
      style.setProperty('--st-tilt', Math.round((r() - 0.5) * 8) + 'deg');
    }
  });
}

/** The texture skin + "textured" class for a piece (same pick as the desk: seeded by the clue id). */
export function texturePiece(item, el) {
  if (!state.textures) return;
  var skinEl = el.querySelector('.piece-skin');
  if (skinEl && !skinEl.style.getPropertyValue('--skin-tex')) {
    var tex = pickSkinTexVar(item, mulberry32(hashString(item.id)));
    if (tex) skinEl.style.setProperty('--skin-tex', tex);
  }
  var hasType = PAPER_FAMILY[item.zone]
    ? !!(skinEl && skinEl.style.getPropertyValue('--skin-tex'))
    : state.textures.has({ rack: 'slide.webp', tubes: 'film.webp' }[item.zone]);
  el.classList.toggle('textured', !!hasType);
}

/** Seeded variety for paper-family pieces (stickies/papers/photos/scripts). */
export function decoratePaperPiece(b, item, rng) {
  var skin = document.createElement('span');
  skin.className = 'piece-skin';
  skin.setAttribute('aria-hidden', 'true');
  // Seeded horizontal flip for variety — but never on rx (or photo, which
  // no longer reaches here): flipping baked Rx/photo content reads backwards.
  var flip = rng() < 0.5 ? '1' : '-1';
  skin.style.setProperty('--skin-flip', item.zone === 'rx' ? '1' : flip);
  var bright = (0.965 + rng() * 0.07).toFixed(3);
  var hue = (-4 + rng() * 8).toFixed(1);
  skin.style.setProperty('--skin-filter', 'brightness(' + bright + ') hue-rotate(' + hue + 'deg)');
  var tex = pickSkinTexVar(item, rng);
  if (tex) skin.style.setProperty('--skin-tex', tex);
  if (item.zone === 'rx') skin.style.setProperty('--skin-skew', (-1.5 + rng() * 3).toFixed(2) + 'deg');
  b.appendChild(skin);
}

export function pieceLocation(id) {
  var game = state.game;
  var cell = game.cellOfItem(id);
  if (cell) return { kind: 'tray', box: cell.box, slot: cell.slot, locked: game.isBoxLocked(cell.box) };
  if (state.desk.scope === id) return { kind: 'scope' };
  if (itemById(id).zone === 'tubes') return { kind: 'wall' };
  return { kind: 'desk' };
}

/* Wall geometry shared by CSS (.xray-rack top) and sizeViewer(). */
var RAIL_TOP = 18;
/* Extra scale for films hanging on the wall (set by sizeViewer()). */
var wallFilmScale = 1;

export function sizeViewer() {
  if (!els.screenPlay || els.screenPlay.hidden) return;

  // The lightbox gets an inline size from layout.json, which otherwise
  // permanently beats the CSS media query meant to shrink it on phones.
  // Below the lightbox breakpoint, clear the inline override so CSS can
  // provide the responsive size.
  var wallH = els.wallArea.getBoundingClientRect().height;
  if (window.innerWidth <= 760) {
    els.lightboxScreen.style.width = '';
    els.lightboxScreen.style.height = '';
    wallFilmScale = 1;
  } else if (state.layout && state.layout.lightbox) {
    // The box hangs under the rail and must end ~20px above the desk, so its
    // height comes from the wall (layout.json keeps its aspect ratio). Films
    // on the wall shrink to match so they hang inside the wall band too.
    var L = state.layout.lightbox;
    var boxH = Math.max(90, Math.round(wallH - RAIL_TOP - 8 - 20));
    els.lightboxScreen.style.width = Math.round(boxH * L.w / L.h) + 'px';
    els.lightboxScreen.style.height = boxH + 'px';
    var filmH = 148 * ((state.layout.pieceScale || {}).film || 1);
    wallFilmScale = Math.min(1, (boxH * 0.9) / filmH);
  }
  if (els.playArea) els.playArea.style.setProperty('--wall-film-scale', String(wallFilmScale));
  clampMachinesToDesk();

  if (window.innerWidth < 900) {
    els.scopePanel.style.width = '';
    els.scopePanel.style.top = '';
    els.scopeDisplayWrap.style.width = '';
    els.scopeDisplayWrap.style.height = '';
    els.wallArea.style.removeProperty('--rail-left');
    return;
  }
  // The monitor hangs on the wall: sized from the wall's height (8px from
  // its top, room for the 8px mount below) so it never reaches the desk.
  var mainR = els.scopePanel.parentElement.getBoundingClientRect();
  var wallR = els.wallArea.getBoundingClientRect();
  var bezel = 12 * 2;
  var displayH = Math.max(120, wallH - 8 - 10 - bezel);
  var displayW = clamp(Math.min(window.innerWidth * 0.3, displayH * 1.6), 200, 460);
  els.scopeDisplayWrap.style.width = displayW + 'px';
  els.scopeDisplayWrap.style.height = displayH + 'px';
  els.scopePanel.style.width = (displayW + bezel) + 'px';
  els.scopePanel.style.top = (wallR.top - mainR.top + 8) + 'px';
  // The rail (and the light box at its left end) start clear of the monitor.
  var monRight = els.scopePanel.getBoundingClientRect().right - wallR.left;
  els.wallArea.style.setProperty('--rail-left', Math.round(monRight + Math.max(40, wallR.width * 0.04)) + 'px');
  renderScopeView();
}

/** Keep the microscope stage inside the tabletop after every layout pass. */
export function clampMachinesToDesk() {
  if (!els.deskSurface) return;
  var deskRect = els.deskSurface.getBoundingClientRect();
  if (!deskRect.width || !deskRect.height) return;
  var margin = 0;
  [els.machineScope].forEach(function (el) {
    if (!el || el.hidden) return;
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var curLeft = r.left - deskRect.left;
    var curTop = r.top - deskRect.top;
    var maxLeft = Math.max(margin, deskRect.width - r.width - margin);
    var maxTop = Math.max(margin, deskRect.height - r.height - margin);
    var newLeft = clamp(curLeft, margin, maxLeft);
    var newTop = clamp(curTop, margin, maxTop);
    if (Math.abs(newLeft - curLeft) > 0.5) el.style.left = newLeft + 'px';
    if (Math.abs(newTop - curTop) > 0.5) el.style.top = newTop + 'px';
  });
}

export function syncHintsBtn() {
  if (!els.btnHints) return;
  var phase = state.game ? state.game.phase : null;
  var isOver = phase === 'won' || phase === 'lost';
  els.btnHints.disabled = isOver;
  // Finished: "See results" replaces Hints, and Restart becomes a glowing "Play again".
  var see = els.btnSeeResults;
  if (see) {
    see.hidden = !isOver;
    els.btnHints.hidden = isOver && !state.previewMode;
    if (state.previewMode) see.hidden = true;
  }
  if (els.btnReset) {
    els.btnReset.classList.toggle('is-play-again', isOver);
    els.btnReset.setAttribute('aria-label', isOver ? 'Play again' : 'Restart puzzle');
    var lab = els.btnReset.querySelector('.btn-restart-label');
    if (lab) lab.textContent = isOver ? 'Play again' : 'Restart';
  }
}

export function syncAll() {
  if (!state.game) return;
  sizeViewer();
  fitPieceLabels();
  syncHeader();
  syncTrays();
  syncMachines();
  syncPieces();
  syncRevealNote();
  syncHintsBtn();
}

export function fitPieceLabels() {
  var game = state.game;
  if (!game || !state.pieceEls) return;
  game.puzzle.items.forEach(function (item) {
    var pieceEl = state.pieceEls[item.id];
    if (!pieceEl) return;
    var cfg = LABEL_FIT_ZONES[item.zone];
    if (!cfg) return;
    var textEl = pieceEl.querySelector(cfg.sel);
    if (!textEl) return; // e.g. a photo with an image has no caption span
    fitOneLabel(textEl, cfg.maxLines, item);
  });
}

export function fitOneLabel(textEl, maxLines, item) {
  // Reset to the natural (unshrunk) size before measuring — otherwise a
  // previous fit pass's scale would corrupt this one's baseline reading.
  textEl.style.removeProperty('--fit-scale');
  var cs = window.getComputedStyle(textEl);
  var baseFontPx = parseFloat(cs.fontSize) || 12;
  var lineHeightPx = parseFloat(cs.lineHeight);
  if (!isFinite(lineHeightPx)) lineHeightPx = baseFontPx * 1.2; // 'normal' fallback
  var lineHeightRatio = lineHeightPx / baseFontPx;
  var floorScale = Math.min(1, LABEL_FIT_MIN_PX / baseFontPx);

  // Measure the natural line count at scale=1 with a single read, then
  // compute the target scale arithmetically (one write) and verify with
  // at most 2 extra shrink steps. The old per-step write→read loop
  // forced a reflow every iteration — this cuts it to ≤3 reads per label.
  var scale = 1;
  var linesNatural = textEl.scrollHeight / lineHeightPx;
  if (linesNatural > maxLines * LABEL_FIT_TOLERANCE) {
    var rawScale = (maxLines * LABEL_FIT_TOLERANCE) / linesNatural;
    scale = Math.max(floorScale, Math.floor(rawScale / LABEL_FIT_STEP) * LABEL_FIT_STEP);
    textEl.style.setProperty('--fit-scale', String(scale));
    // Verification: at most 2 extra steps if the linear estimate was off
    // (word-wrap is non-linear — one or two corrections handle all real cases).
    for (var pass = 0; pass < 2 && scale > floorScale; pass++) {
      var curLineHeightPx = lineHeightRatio * baseFontPx * scale;
      if (textEl.scrollHeight / curLineHeightPx <= maxLines * LABEL_FIT_TOLERANCE) break;
      scale = Math.max(floorScale, +(scale - LABEL_FIT_STEP).toFixed(3));
      textEl.style.setProperty('--fit-scale', String(scale));
    }
  }

  var override = item && isFinite(item.labelScale) && item.labelScale > 0 ? item.labelScale : null;
  var finalScale = override ? clamp(scale * override, 0.35, 2) : scale;
  textEl.style.setProperty('--fit-scale', String(finalScale));
}

export function syncHeader() {
  var game = state.game;
  var puzzle = game.puzzle;
  els.puzzleTitle.textContent = puzzle.title;
  els.puzzleDate.textContent = puzzle.date || '';
  document.title = puzzle.title + ' · Pathology Connections';

  els.mistakeTracker.innerHTML = '';
  var box = document.createElement('div');
  box.className = 'guesses';
  box.id = 'guesses-box';
  var lab = document.createElement('span');
  lab.className = 'guesses-label';
  lab.textContent = state.settings.casual ? 'Wrong guesses' : 'Guesses left';
  box.appendChild(lab);
  if (state.settings.casual) {
    var count = document.createElement('span');
    count.className = 'guesses-count';
    count.textContent = String(game.mistakes);
    box.appendChild(count);
  } else {
    var wrap = document.createElement('div');
    wrap.className = 'pips';
    for (var i = 0; i < MAX_MISTAKES; i++) {
      var pip = document.createElement('span');
      pip.className = 'pip' + (i < game.mistakes ? ' used' : '');
      wrap.appendChild(pip);
    }
    box.appendChild(wrap);
    var count2 = document.createElement('span');
    count2.className = 'guesses-count';
    count2.textContent = String(Math.max(0, MAX_MISTAKES - game.mistakes));
    box.appendChild(count2);
  }
  els.mistakeTracker.appendChild(box);
  els.mistakeTracker.setAttribute('aria-label',
    state.settings.casual ? game.mistakes + ' wrong guesses so far' : Math.max(0, MAX_MISTAKES - game.mistakes) + ' guesses left');
}

export function syncTrays() {
  var game = state.game;
  for (var b = 0; b < BOX_COUNT; b++) {
    var locked = game.isBoxLocked(b);
    var solvedEntry = null;
    for (var i = 0; i < game.solved.length; i++) {
      if (game.solved[i].boxIndex === b) solvedEntry = game.solved[i];
    }
    var group = solvedEntry
      ? game.puzzle.groups.find(function (g) { return g.id === solvedEntry.groupId; })
      : null;

    trayEls[b].classList.toggle('is-locked', locked);
    if (group) {
      trayEls[b].style.setProperty('--group-color', 'var(--tier-' + group.tier + ')');
      trayEls[b].style.setProperty('--group-ink', 'var(--tier-' + group.tier + '-ink)');
      trayHeaderEls[b].textContent = group.name;
    } else {
      trayEls[b].style.removeProperty('--group-color');
      trayEls[b].style.removeProperty('--group-ink');
      trayHeaderEls[b].textContent = 'Tray ' + String.fromCharCode(65 + b);
    }

    var count = game.staging[b].filter(function (c) { return c !== null; }).length;
    lockBtnEls[b].disabled = locked || count !== GROUP_SIZE;
    lockBtnEls[b].hidden = locked;
  }
}

/* ── Machines sync ────────────────────────────────────────────────── */

export function hintsLeft() {
  return 0;
}

export function syncMachines() {
  if (hasMachine('scope')) {
    renderScopeView();
    // keep redrawing while a slide on the stage is still gliding into place
    clearTimeout(scopeLate);
    var last = null, tries = 0, calm = 0;
    var follow = function () {
      var el = state.desk && state.desk.scope && state.pieceEls[state.desk.scope];
      var r = el ? el.getBoundingClientRect() : null, key = r ? Math.round(r.left * 4) + ',' + Math.round(r.top * 4) : '';
      renderScopeView();
      calm = key === last ? calm + 1 : 0; // still for a few checks in a row = settled
      last = key;
      if (calm < 4 && ++tries < 25) scopeLate = setTimeout(follow, 90);
    };
    scopeLate = setTimeout(follow, 90);
  }
  // Printer counter chips removed (v15: printer is retired from hint duties).
  if (els.printerCount) els.printerCount.innerHTML = '';
}


/* ── Scope display ────────────────────────────────────────────────── */

export function makeLabelSpecimen(item) {
  var w = 900, h = 560;
  var c = document.createElement('canvas');
  c.width = w; c.height = h;
  var ctx = c.getContext('2d');
  if (!ctx) return c;
  var rng = mulberry32(hashString(item.id));

  var grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#f6ebf0');
  grad.addColorStop(1, '#eddbe5');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // faint smear field
  for (var i = 0; i < 26; i++) {
    ctx.beginPath();
    ctx.ellipse(rng() * w, rng() * h, 30 + rng() * 110, 18 + rng() * 60, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(214,120,150,' + (0.04 + rng() * 0.07).toFixed(3) + ')';
    ctx.fill();
  }
  // speckles
  for (var j = 0; j < 140; j++) {
    ctx.beginPath();
    ctx.arc(rng() * w, rng() * h, 0.6 + rng() * 2.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(96,44,96,' + (0.08 + rng() * 0.16).toFixed(3) + ')';
    ctx.fill();
  }

  // the etched word
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  var size = 170;
  ctx.font = '700 ' + size + 'px Georgia, serif';
  while (ctx.measureText(item.label).width > w * 0.86 && size > 40) {
    size -= 10;
    ctx.font = '700 ' + size + 'px Georgia, serif';
  }
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((-3 + rng() * 6) * Math.PI / 180);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText(item.label, 2, 3);
  ctx.fillStyle = 'rgba(93,58,102,0.6)';
  ctx.fillText(item.label, 0, 0);
  ctx.strokeStyle = 'rgba(93,58,102,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeText(item.label, 0, 0);
  ctx.restore();
  return c;
}

/** Resolve the docked slide's view source (cached; images load async). */
export function scopeSource(item) {
  var cached = state.scopeSources[item.id];
  if (cached) return cached.ready ? cached.el : null;
  if (item.scope && item.scope.image) {
    var img = new Image();
    var entry = { el: img, ready: false };
    state.scopeSources[item.id] = entry;
    img.onload = function () { entry.ready = true; renderScopeView(); };
    img.onerror = function () {
      // fall back to the etched-label specimen
      state.scopeSources[item.id] = { el: makeLabelSpecimen(item), ready: true };
      renderScopeView();
    };
    img.src = item.scope.image;
    return null;
  }
  var spec = { el: makeLabelSpecimen(item), ready: true };
  state.scopeSources[item.id] = spec;
  return spec.el;
}

/** Scope-screen canvas colors, read from the theme tokens at draw time. */
function scopeTone() {
  var cs = getComputedStyle(document.documentElement);
  function v(name, fallback) { return cs.getPropertyValue(name).trim() || fallback; }
  return {
    bedA: v('--scope-bed-a', '#f4f5fa'),
    bedB: v('--scope-bed-b', '#d6d9e4'),
    ring: v('--scope-ring', 'rgba(58, 63, 76, 0.25)'),
    busy: v('--scope-busy', 'rgba(75, 63, 176, 0.35)'),
  };
}

/* Focus feel: the monitor stays lit. A slide that is moving over the light
   is out of focus; once it lies flat on the stage it comes into focus.
   Glass stacks like real glass: a slide hovering over one already on the
   stage shows as a blurred layer on top of the sharp one, and when it is
   dropped the old picture fades out while the new one focuses in.
   Blur is drawn on the canvas (downscale, then smooth upscale), so one layer
   can be blurred and the other sharp, in every browser. */
var scopePreview = null;  // a slide hovering over the light (or being lifted off it)
var scopeUnder = null;    // the slide that was on the stage while another hovered
var scopeAnim = null;     // { id, old, t0 }: a slide focusing in after landing
var scopeBlocked = false, scopeLate = 0, scopeScratch = null;
var SCOPE_FOCUS_MS = 700;

function scopeHover(id) {
  if (scopePreview === id) return;
  scopePreview = id;
  if (!id) scopeUnder = null;
  renderScopeView();
}
/* The monitor shows the stage's light circle, magnified, 1:1 for everything
   over it: slides, pieces covering the light and the player's cursor all map
   through this one field (the circle's width, cropped to the monitor's
   shape). Nothing outside the circle reaches the monitor. */
function scopeField() {
  var glass = els.scopeStage && els.scopeStage.querySelector('.scope-stage-glass');
  if (!glass || !els.scopeDisplayWrap) return null;
  var g = glass.getBoundingClientRect();
  var mw = els.scopeDisplayWrap.clientWidth, mh = els.scopeDisplayWrap.clientHeight;
  if (!g.width || !mw || !mh) return null;
  // the view is the middle of the circle, small enough to sit inside a
  // docked slide's glass, so a slide on the stage fills the monitor edge to edge
  var w = g.width * 0.78, h = w * mh / mw;
  return { left: g.left + g.width / 2 - w / 2, top: g.top + g.height / 2 - h / 2, w: w, h: h };
}
/* Is any of this element over the light? Returns its rect, or null. */
function overField(el) {
  var F = scopeField();
  if (!F || !el) return null;
  var r = el.getBoundingClientRect();
  if (!r.width || r.right <= F.left || r.left >= F.left + F.w || r.bottom <= F.top || r.top >= F.top + F.h) return null;
  return r;
}
function scopeTrack(d) {
  if (!hasMachine('scope')) return;
  if (!overField(d.el)) { scopeHover(null); return; }
  scopePreview = d.id;
  scopeUnder = state.desk.scope && state.desk.scope !== d.id ? state.desk.scope : null;
  renderScopeView();
}
/* Start the focus-in for a slide that just landed (old = the one it replaced). */
function scopeFocusIn(id, old) {
  scopeAnim = { id: id, old: old && old !== id ? old : null, t0: performance.now() };
  // the replaced slide glides off across the desk; the monitor follows its real
  // position every frame, so the picture leaves at the same direction and speed
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) scopeAnim.t0 -= SCOPE_FOCUS_MS / 2;
  renderScopeView();
}
/* After a slide drag ends: focus in what landed, or settle back. */
function scopeSettle(id) {
  var under = scopeUnder, was = scopePreview;
  scopePreview = null; scopeUnder = null;
  if (state.desk && state.desk.scope === id && was === id) scopeFocusIn(id, under);
  else renderScopeView();
}

/* One slide as the light sees it, at its real place over the circle: the
   tinted glass with its edges, the specimen (a patch the size of the view,
   centered where the light sits when the slide is on the stage), and the
   frosted label end, which blocks most light, with its letter darker still.
   Drawn through a small scratch canvas so blur (0..1) is a cheap downscale +
   smooth upscale, multiplied onto the light below. */
function drawSlideLayer(ctx, cw, ch, dpr, id, el, blur, alpha) {
  var F = scopeField();
  if (!F || !el || alpha <= 0) return true;
  var src = scopeSource(itemById(id));
  var glassEl = el.querySelector('.slide-glass') || el;
  var R = glassEl.getBoundingClientRect();
  if (!R.width) return true;
  var k = cw / F.w;
  var X = function (x) { return (x - F.left) * k; }, Y = function (y) { return (y - F.top) * k; };
  if (X(R.right) < 0 || X(R.left) > cw || Y(R.bottom) < 0 || Y(R.top) > ch) return !!src;
  var f = 1 / (1 + blur * 32); // a moving slide is well above the focal plane: very soft
  var w = Math.max(2, Math.round(cw * dpr * f)), h = Math.max(2, Math.round(ch * dpr * f));
  var off = scopeScratch || (scopeScratch = document.createElement('canvas'));
  off.width = w; off.height = h;
  var o = off.getContext('2d');
  o.setTransform(w / cw, 0, 0, h / ch, 0, 0);
  o.fillStyle = '#fff'; // white where there is no glass: multiplies to plain light
  o.fillRect(0, 0, cw, ch);
  var gx = X(R.left), gy = Y(R.top), gw = R.width * k, gh = R.height * k;
  o.fillStyle = 'rgba(214, 224, 226, 0.35)'; // the glass itself, faintly tinted
  o.fillRect(gx, gy, gw, gh);
  if (src) {
    var sw = src.width, sh = src.height, cover = Math.max(cw / sw, ch / sh), vw = cw / cover, vh = ch / cover;
    var px = X(R.left + R.width / 2) - cw / 2, py = Y(R.top + R.height / 2) - ch / 2; // docked: centered on the light
    o.save();
    o.beginPath(); o.rect(gx, gy, gw, gh); o.clip();
    o.imageSmoothingEnabled = true;
    o.imageSmoothingQuality = 'high';
    o.drawImage(src, (sw - vw) / 2, (sh - vh) / 2, vw, vh, px, py, cw, ch);
    o.restore();
  }
  o.strokeStyle = 'rgba(40, 46, 52, 0.6)'; // the glass edges
  o.lineWidth = Math.max(2, k * 0.9);
  o.strokeRect(gx, gy, gw, gh);
  // the frosted label as drawn in the slide image: the right end of the glass
  var lx = R.left + R.width * 0.795, lw = R.width * 0.2, ly = R.top + R.height * 0.02, lh = R.height * 0.96;
  o.fillStyle = 'rgba(46, 42, 36, 0.8)'; // paper blocks most of the light
  o.fillRect(X(lx), Y(ly), lw * k, lh * k);
  var letter = state.slideLetters[id] || '';
  if (letter) {
    o.fillStyle = 'rgba(8, 8, 8, 0.95)';
    o.font = '700 ' + Math.round(lh * k * 0.55) + 'px ' + getComputedStyle(document.body).fontFamily;
    o.textAlign = 'center';
    o.textBaseline = 'middle';
    o.fillText(letter, X(lx + lw / 2), Y(ly + lh / 2));
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'multiply';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // on top of the downscale, a true blur where the browser has one: the whole
  // slide (specimen, glass edges, label) goes soft together
  if (blur > 0 && 'filter' in ctx) ctx.filter = 'blur(' + (blur * Math.min(cw, ch) * 0.05).toFixed(1) + 'px)';
  ctx.drawImage(off, 0, 0, w, h, 0, 0, cw, ch);
  ctx.restore();
  return !!src;
}

/* Anything opaque lying over the stage's light (a photo, a note, paper) blocks
   it, so its shadow shows on the monitor where it covers the opening. Films
   are see-through, so they only dim it; glass slides let the light through. */
function drawScopeBlockers(ctx, cw, ch) {
  scopeBlocked = false;
  var g = scopeField();
  if (!g || !state.game || !state.desk) return;
  var kx = cw / g.w, ky = ch / g.h;
  state.game.puzzle.items.forEach(function (item) {
    if (item.zone === 'rack') return;
    var el = state.pieceEls[item.id];
    if (!el || el.style.visibility === 'hidden') return;
    var r = el.getBoundingClientRect();
    var ix = r.width * 0.06, iy = r.height * 0.06; // the box is a bit bigger than a tilted piece
    var L = r.left + ix, R = r.right - ix, T = r.top + iy, B = r.bottom - iy;
    if (R <= g.left || L >= g.left + g.w || B <= g.top || T >= g.top + g.h) return;
    scopeBlocked = true;
    var x = (L - g.left) * kx, y = (T - g.top) * ky, w = (R - L) * kx, h = (B - T) * ky;
    var soft = Math.round(Math.min(cw, ch) * 0.06);
    var ink = item.zone === 'tubes' ? 'rgba(10, 10, 12, 0.8)' : '#080706';
    ctx.save();
    // the piece lies above the light, so its edge is soft: a blurred shape
    // across the edge, and solid black inside it, so nothing of the slide
    // shows through an opaque piece
    ctx.filter = 'blur(' + soft + 'px)';
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, w, h);
    ctx.filter = 'none';
    if (w > soft * 3 && h > soft * 3) ctx.fillRect(x + soft * 1.5, y + soft * 1.5, w - soft * 3, h - soft * 3);
    ctx.restore();
  });
  // the player's own cursor casts a shadow too: the open hand while hovering
  // something it can pick up, the fist while holding something
  if (scopeHand && scopeHand.shape) drawHandShadow(ctx, cw, ch, g, kx, ky);
}
function drawHandShadow(ctx, cw, ch, g, kx, ky) {
  var W = 22;             // the cursor's real size on screen (the system hand is ~22px)
  var ox = (scopeHand.x - g.left) * kx, oy = (scopeHand.y - g.top) * ky;
  var u = W * kx;         // one hand-width on the monitor
  if (ox + u < 0 || ox - u > cw || oy + u < 0 || oy - u > ch) return;
  var dpr = window.devicePixelRatio || 1, f = 0.07 / dpr; // small scratch canvas: the hand is above the light, so its shadow is soft
  var w = Math.max(8, Math.round(cw * dpr * f)), h = Math.max(8, Math.round(ch * dpr * f));
  var off = document.createElement('canvas');
  off.width = w; off.height = h;
  var o = off.getContext('2d');
  o.scale(w / cw, h / ch);
  o.translate(ox, oy); // the cursor's hotspot is the middle of the hand
  o.scale(u, u);
  o.fillStyle = o.strokeStyle = '#000';
  o.lineCap = 'round';
  var bar = function (x1, y1, x2, y2, t) { o.lineWidth = t; o.beginPath(); o.moveTo(x1, y1); o.lineTo(x2, y2); o.stroke(); };
  var blob = function (x, y, rx, ry) { o.beginPath(); o.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); o.fill(); };
  if (scopeHand.shape === 'arrow') {
    // the plain pointer: its tip is the hotspot, so draw from the tip
    o.translate(0.5, 0.5); // undo the hand's centering below (hand units are centered)
    o.beginPath();
    o.moveTo(-0.5, -0.5); o.lineTo(-0.5, 0.36); o.lineTo(-0.29, 0.16); o.lineTo(-0.14, 0.5);
    o.lineTo(0.01, 0.44); o.lineTo(-0.14, 0.11); o.lineTo(0.13, 0.11); o.closePath();
    o.fill();
  } else if (scopeHand.shape === 'fist') {
    blob(0, 0.14, 0.38, 0.32);                               // closed hand
    [-0.27, -0.09, 0.09, 0.27].forEach(function (x) { blob(x, -0.16, 0.11, 0.12); }); // curled fingers
    blob(-0.36, 0.08, 0.12, 0.16);                           // thumb tucked at the side
  } else {
    blob(0.02, 0.24, 0.33, 0.3);                             // palm
    bar(-0.23, 0.05, -0.25, -0.42, 0.15);                    // fingers spread up
    bar(-0.06, 0.0, -0.06, -0.52, 0.15);
    bar(0.11, 0.0, 0.13, -0.48, 0.15);
    bar(0.26, 0.08, 0.31, -0.32, 0.14);
    bar(-0.26, 0.32, -0.52, 0.02, 0.15);                     // thumb out to the side
  }
  ctx.save();
  ctx.globalAlpha = 0.86; // the same hand at the same height, whatever it holds
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if ('filter' in ctx) ctx.filter = 'blur(' + (Math.min(cw, ch) * 0.03).toFixed(1) + 'px)'; // the hand is above the light
  ctx.drawImage(off, 0, 0, w, h, 0, 0, cw, ch);
  ctx.restore();
  scopeBlocked = true;
}
/* Track the pointer near the stage so the hand's shadow follows it; redraw
   at most once a frame, and once more after it leaves to clear the shadow. */
var scopeHand = null, scopeHandQueued = false;
function onScopePointer(ev) {
  if (!els.scopeStage || !els.screenPlay || els.screenPlay.hidden || !hasMachine('scope')) return;
  var g = scopeField();
  if (!g) return;
  var near = ev.type !== 'pointerleave' && ev.clientX > g.left - 14 && ev.clientX < g.left + g.w + 14 &&
    ev.clientY > g.top - 14 && ev.clientY < g.top + g.h + 14; // only a hand over the light shades it
  // which cursor the player sees: the fist while holding, the open hand over something to pick up
  var shape = null;
  if (near) {
    if (state.drag && ev.type !== 'pointerup') shape = 'fist';
    else {
      var t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      var cur = t ? getComputedStyle(t).cursor : '';
      shape = cur === 'grabbing' ? 'fist' : cur === 'grab' ? 'hand' : (state.desk && !state.desk.scope ? 'arrow' : null);
    }
  }
  var next = shape ? { x: ev.clientX, y: ev.clientY, shape: shape } : null;
  if (!next && !scopeHand) return;
  if (next && scopeHand && next.x === scopeHand.x && next.y === scopeHand.y && next.shape === scopeHand.shape) return;
  scopeHand = next;
  if (scopeHandQueued) return;
  scopeHandQueued = true;
  requestAnimationFrame(function () { scopeHandQueued = false; renderScopeView(); });
}
['pointermove', 'pointerdown', 'pointerup'].forEach(function (t) { document.addEventListener(t, onScopePointer, { passive: true }); });
// when the slide on the stage finishes gliding into place, show it where it landed
document.addEventListener('transitionend', function (ev) {
  var id = state.desk && state.desk.scope;
  if (id && ev.target === state.pieceEls[id]) renderScopeView();
});
document.documentElement.addEventListener('pointerleave', onScopePointer, { passive: true });
/* Is this element over the stage's light (or was something there last draw)? */
function nearScopeLight(el) {
  if (scopeBlocked) return true;
  var g = scopeField();
  if (!g || !el) return false;
  var r = el.getBoundingClientRect();
  return !(r.right <= g.left || r.left >= g.left + g.w || r.bottom <= g.top || r.top >= g.top + g.h);
}

export function renderScopeView() {
  var canvas = els.scopeCanvas;
  if (!canvas) return;
  var cw = els.scopeDisplayWrap.clientWidth;
  var ch = els.scopeDisplayWrap.clientHeight;
  if (cw < 10 || ch < 10) return;
  var dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // idle bed
  var bed = ctx.createRadialGradient(cw / 2, ch / 2, 10, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
  var tone = scopeTone();
  bed.addColorStop(0, tone.bedA);
  bed.addColorStop(1, tone.bedB);
  ctx.fillStyle = bed;
  ctx.fillRect(0, 0, cw, ch);

  var docked = state.desk && state.desk.scope;
  var titleEl = document.getElementById('scope-slide-title');
  if (titleEl) titleEl.textContent = docked ? 'Slide ' + (state.slideLetters[docked] || '') : '';

  // the lamp is on: an empty stage (or bare glass) shows plain bright light
  var lamp = ctx.createRadialGradient(cw / 2, ch / 2, 0, cw / 2, ch / 2, Math.max(cw, ch) * 0.75);
  lamp.addColorStop(0, '#fffdf7');
  lamp.addColorStop(0.6, '#f1ece0');
  lamp.addColorStop(1, '#cbc4b4');
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, cw, ch);

  var ready = true;
  if (scopeAnim && scopeAnim.id !== docked) scopeAnim = null; // superseded
  if (scopeAnim) {
    var t = Math.min(1, (performance.now() - scopeAnim.t0) / SCOPE_FOCUS_MS);
    var e = t * t * (3 - 2 * t); // ease in and out, so the blur visibly lingers
    var moving = false;
    if (scopeAnim.old) {
      var oldEl = state.pieceEls[scopeAnim.old], or = overField(oldEl);
      if (or) {
        drawSlideLayer(ctx, cw, ch, dpr, scopeAnim.old, oldEl, 1, 1); // moving glass: out of focus
        moving = !scopeAnim.last || Math.abs(or.left - scopeAnim.last.left) + Math.abs(or.top - scopeAnim.last.top) > 0.2;
        scopeAnim.last = or;
      }
    }
    ready = drawSlideLayer(ctx, cw, ch, dpr, scopeAnim.id, state.pieceEls[scopeAnim.id], 1 - e, 1);
    moving = moving || (function () { // the new slide settling onto the stage
      var nr = state.pieceEls[scopeAnim.id] && state.pieceEls[scopeAnim.id].getBoundingClientRect();
      var was = scopeAnim.lastNew; scopeAnim.lastNew = nr;
      return !!(nr && was && Math.abs(nr.left - was.left) + Math.abs(nr.top - was.top) > 0.2);
    })();
    if ((t < 1 || moving) && performance.now() - scopeAnim.t0 < 2000) requestAnimationFrame(renderScopeView);
    else scopeAnim = null;
  } else if (docked && docked !== scopePreview) {
    // a second glass on top throws the one below a little out of focus
    ready = drawSlideLayer(ctx, cw, ch, dpr, docked, state.pieceEls[docked], scopePreview ? 0.2 : 0, 1);
  }
  if (scopePreview && !scopeAnim) {
    // the moving slide: out of focus, only where it is over the light
    ready = drawSlideLayer(ctx, cw, ch, dpr, scopePreview, state.pieceEls[scopePreview], 1, 1) && ready;
  }
  if (!ready) {
    // image still loading: soft shimmer ring
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, Math.min(cw, ch) * 0.3, 0, Math.PI * 2);
    ctx.strokeStyle = tone.busy;
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // soft vignette so it reads as an eyepiece feed
  var vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.42, cw / 2, ch / 2, Math.max(cw, ch) * 0.72);
  vg.addColorStop(0, 'rgba(20, 22, 36, 0)');
  vg.addColorStop(1, 'rgba(20, 22, 36, 0.35)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, cw, ch);
  drawScopeBlockers(ctx, cw, ch);
}

/* ── Film lighting ────────────────────────────────────────────────── */

export function updateFilmLighting() {
  if (!state.game || !state.desk) return;
  if (!hasMachine('lightbox')) return; // no box, nothing lights
  var boxR = els.lightboxScreen.getBoundingClientRect();
  state.game.puzzle.items.forEach(function (item) {
    if (item.zone !== 'tubes') return;
    var el = state.pieceEls[item.id];
    if (!el) return;
    var lit = el.firstChild && el.querySelector('.film-lit');
    if (!lit) return;
    var r = el.getBoundingClientRect();
    if (boxR.left >= r.right || boxR.right <= r.left || boxR.top >= r.bottom || boxR.bottom <= r.top) {
      lit.style.clipPath = 'inset(100%)';
      return;
    }
    // The overlap is measured on screen, but clip-path insets apply before
    // the piece's scale() transform: convert back to the film's own pixels.
    var k = el.offsetWidth ? r.width / el.offsetWidth : 1;
    var top = Math.max(0, boxR.top - r.top) / k;
    var left = Math.max(0, boxR.left - r.left) / k;
    var right = Math.max(0, r.right - boxR.right) / k;
    var bottom = Math.max(0, r.bottom - boxR.bottom) / k;
    lit.style.clipPath = 'inset(' + top.toFixed(1) + 'px ' + right.toFixed(1) + 'px ' + bottom.toFixed(1) + 'px ' + left.toFixed(1) + 'px)';
  });
}

/** Films animate into place over ~0.22s — recompute after they settle. */
export function scheduleFilmLighting() {
  updateFilmLighting();
  clearTimeout(state.filmLightTimer);
  state.filmLightTimer = setTimeout(updateFilmLighting, 280);
}

/* ── Slot-fit helpers ────────────────────────────────────────────── */

/* TRAY_PC_SCALE must stay in sync with `.piece.in-tray { --pc-scale: 0.82 }`
   in styles.css. If that CSS value changes, update this constant too. */
var TRAY_PC_SCALE = 0.82;
var SLOT_PAD = 6; // px kept clear inside the slot on each axis

/* Zone → layout.json pieceScale key, which applyLayout() writes to
   --scale-<key> on :root; each .piece-<kind> rule reads it as --type-scale. */
var ZONE_TO_SCALE_KEY = {
  corkboard: 'sticky',
  folder: 'paper',
  rack: 'slide',
  tubes: 'film',
  photo: 'photo',
  rx: 'rx',
};

function pieceTypeScale(item) {
  var key = ZONE_TO_SCALE_KEY[item.zone];
  if (!key || !state.layout || !state.layout.pieceScale) return 1;
  return state.layout.pieceScale[key] || 1;
}

/* Mirror of styles.css (search --responsive-scale at the 760px breakpoint):
   @media (max-width: 760px) { .piece { --responsive-scale: clamp(0.72, calc(100vw / 760px), 1); } }
   Breakpoint 760px, clamp floor 0.72, cap 1. */
function responsiveScale() {
  if (window.innerWidth > 760) return 1;
  return Math.min(1, Math.max(0.72, window.innerWidth / 760));
}

/* Pure math: given slot inner dimensions, untransformed piece box, and the
   combined base scale (pc-scale * type-scale * responsive-scale), return the
   largest additional factor ≤ 1 that keeps the piece inside the slot.
   Exported so window.__dp2d.fitFactor gives a browser debug hook. */
export function fitFactor(innerW, innerH, offW, offH, base) {
  if (innerW <= 0 || innerH <= 0 || offW <= 0 || offH <= 0) return 1;
  var w = offW * base;
  var h = offH * base;
  return Math.min(1, innerW / w, innerH / h);
}

function slotFitScale(el, slotEl, item) {
  var innerW = slotEl.clientWidth - SLOT_PAD;
  var innerH = slotEl.clientHeight - SLOT_PAD;
  var typeScale = pieceTypeScale(item);
  var responsive = responsiveScale();
  var base = TRAY_PC_SCALE * typeScale * responsive;
  return fitFactor(innerW, innerH, el.offsetWidth, el.offsetHeight, base);
}

/* ── Piece sync ───────────────────────────────────────────────────── */

export function syncPieces() {
  var game = state.game;
  var deskRect = rectRel(els.deskSurface);
  var wallRect = rectRel(els.xrayRail);
  var stageRect = rectRel(els.scopeStage);

  game.puzzle.items.forEach(function (item) {
    var id = item.id;
    var el = state.pieceEls[id];
    if (!el) return;

    // Textures may arrive after buildPieces — update skin + class then.
    texturePiece(item, el);

    // Legacy printed hint label (idempotent — keeps old in-progress saves readable).
    if (state.desk.labels[id] && !el.querySelector('.hint-label')) {
      var legacyTag = document.createElement('span');
      legacyTag.className = 'hint-label';
      legacyTag.setAttribute('aria-hidden', 'true');
      legacyTag.textContent = item.label;
      el.appendChild(legacyTag);
    }

    // H1 id-tag: shows info.title on image pieces when Label Images hint is used (idempotent).
    var hints = state.desk.hints;
    if (hints && hints.labels
        && (item.zone === 'photo' || item.zone === 'rack' || item.zone === 'tubes')
        && item.info && item.info.title
        && !el.querySelector('.id-tag')) {
      var idTag = document.createElement('span');
      idTag.className = 'id-tag';
      idTag.setAttribute('aria-hidden', 'true');
      idTag.textContent = item.info.title;
      el.appendChild(idTag);
    }

    // H2 pin marker: only show on staged-but-not-locked pieces (idempotent).
    var isPinned = hints && hints.pinned && hints.pinned[id] !== undefined;
    var pieceLocNow = pieceLocation(id);
    var shouldShowPin = isPinned && pieceLocNow.kind === 'tray' && !pieceLocNow.locked;
    var isPeekable = shouldShowPin && (item.zone === 'rack' || item.zone === 'tubes');
    if (shouldShowPin && !el.querySelector('.pin-marker')) {
      var pinMark = document.createElement('span');
      pinMark.className = 'pin-marker';
      pinMark.setAttribute('aria-hidden', 'true');
      el.appendChild(pinMark);
    }
    if (!shouldShowPin && el.querySelector('.pin-marker')) {
      var oldPin = el.querySelector('.pin-marker');
      if (oldPin) oldPin.parentNode.removeChild(oldPin);
    }
    // Loupe badge + zoom-in cursor for peekable pinned pieces (rack/tubes).
    el.classList.toggle('piece-peekable', isPeekable);
    if (isPeekable && !el.querySelector('.peek-loupe')) {
      var loupeEl = document.createElement('span');
      loupeEl.className = 'peek-loupe';
      loupeEl.setAttribute('aria-hidden', 'true');
      el.appendChild(loupeEl);
    }
    if (!isPeekable && el.querySelector('.peek-loupe')) {
      var oldLoupe = el.querySelector('.peek-loupe');
      if (oldLoupe) oldLoupe.parentNode.removeChild(oldLoupe);
    }

    if (state.drag && state.drag.id === id) return; // never fight an active drag

    var loc = pieceLocation(id);
    var frozen = loc.kind === 'tray' && loc.locked;
    var x, y, rot;

    if (loc.kind === 'tray') {
      var slotEl = slotEls[loc.box][loc.slot];
      var slotRect = rectRel(slotEl);
      x = slotRect.cx;
      y = slotRect.cy;
      rot = 0;
      // Scale the piece so it fits entirely inside its slot.
      var fit = slotFitScale(el, slotEl, item);
      el.style.setProperty('--slot-scale', String(fit));
      // Self-correcting pass: after the transform transition finishes,
      // measure the rendered box. If it still overflows by > 0.5 px
      // (e.g. due to sub-pixel rounding in the JS/CSS mirror), apply a
      // proportional correction on top of the initial scale.
      (function (capturedSlotEl, capturedEl) {
        capturedEl.addEventListener('transitionend', function (ev) {
          if (ev.propertyName !== 'transform') return;
          if (!capturedEl.classList.contains('in-tray')) return;
          var sr = capturedSlotEl.getBoundingClientRect();
          var er = capturedEl.getBoundingClientRect();
          var slotInnerW = sr.width - SLOT_PAD / 2;
          var slotInnerH = sr.height - SLOT_PAD / 2;
          if (er.width - slotInnerW > 0.5 || er.height - slotInnerH > 0.5) {
            var cur = parseFloat(capturedEl.style.getPropertyValue('--slot-scale')) || 1;
            var corr = Math.min(slotInnerW / er.width, slotInnerH / er.height);
            capturedEl.style.setProperty('--slot-scale', String(cur * corr));
          }
        }, { once: true });
      }(slotEl, el));
    } else if (loc.kind === 'scope') {
      el.style.removeProperty('--slot-scale');
      x = stageRect.cx;
      y = stageRect.cy; // dead center on the light, so the monitor shows the whole specimen
      rot = 0;
    } else if (loc.kind === 'wall') {
      el.style.removeProperty('--slot-scale');
      var wp = state.desk.pos[id];
      x = wallRect.left + wp.fx * wallRect.width;
      // The rail's top edge is the hanging line. Use the film's height at
      // its on-wall scale (type x narrow-screen x wall fit), not its current
      // rendered box, which may still be mid-transition or tray-sized.
      var filmK = pieceTypeScale(item) * responsiveScale() * wallFilmScale;
      y = wallRect.top + el.offsetHeight * filmK / 2;
      // Keep the whole film on the wall (a film near the rail's right end
      // could otherwise poke past the wall and widen a phone page).
      var wallBand = rectRel(els.wallArea), filmHalfW = el.offsetWidth * filmK / 2;
      if (filmHalfW * 2 <= wallBand.width) x = clamp(x, wallBand.left + filmHalfW, wallBand.right - filmHalfW);
      rot = 0;
    } else {
      el.style.removeProperty('--slot-scale');
      var p = state.desk.pos[id];
      x = deskRect.left + p.fx * deskRect.width;
      y = deskRect.top + p.fy * deskRect.height;
      rot = state.desk.rot[id];
      // Scatter fx/fy plus per-type pieceScale are both authored against a
      // roomy desktop desk; on a narrow phone desk an enlarged piece near
      // the scatter margin's edge can render with part of its box past the
      // desk boundary — and since the desk has no overflow clip, that
      // widens the whole page (the same class of bug the machines had).
      // Clamp the piece's rendered half-size back inside the desk. A 1.7x
      // safety factor stands in for the CSS scale() this box may carry
      // (pieceScale, up to 1.6 in the shipped layout.json) plus rotation
      // slack, without the cost of decomposing the live transform matrix.
      var halfW = (el.offsetWidth / 2) * 1.7, halfH = (el.offsetHeight / 2) * 1.7;
      if (halfW * 2 <= deskRect.width) x = clamp(x, deskRect.left + halfW, deskRect.left + deskRect.width - halfW);
      if (halfH * 2 <= deskRect.height) y = clamp(y, deskRect.top + halfH, deskRect.top + deskRect.height - halfH);
    }

    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.setProperty('--rot', rot + 'deg');
    el.style.zIndex = String(10 + (state.desk.z[id] || 1));

    el.classList.toggle('in-tray', loc.kind === 'tray');
    el.classList.toggle('on-machine', loc.kind === 'scope');
    el.classList.toggle('on-wall', loc.kind === 'wall');
    el.classList.toggle('is-locked', frozen);
    el.tabIndex = frozen ? -1 : 0;

    var noun = PIECE_NOUN[item.zone];
    var where;
    if (loc.kind === 'tray') {
      if (frozen) {
        var g = groupOfItem(game.puzzle, id);
        where = 'locked in ' + g.name;
      } else {
        where = 'in ' + TRAY_NAMES[loc.box] + ', slot ' + (loc.slot + 1);
      }
    } else if (loc.kind === 'scope') {
      where = 'on the microscope stage';
    } else if (loc.kind === 'wall') {
      where = 'on the wall X-ray rail';
    } else {
      where = 'on the desk';
    }
    var labeled = state.desk.labels[id] ? ', labeled' : '';
    var isViewablePinned = isPinned && (item.zone === 'rack' || item.zone === 'tubes');
    var pinnedNote = isPinned ? (isViewablePinned ? ' — pinned, press V or tap to view' : ', pinned by hint') : '';
    var spoken = item.zone === 'rack' ? 'Slide ' + (state.slideLetters[id] || '?') : item.label;
    el.setAttribute('aria-label', spoken + ', ' + noun + labeled + pinnedNote + ', ' + where);
  });

  scheduleFilmLighting();
}

/* ── Label printer ───────────────────────────────────────────────── */

export function printLabel(id) {
  var item = itemById(id);
  if (state.desk.labels[id]) {
    toast('That piece already has a label.');
    announce(item.label + ' already has a label.');
    return false;
  }
  if (!hasMachine('printer')) {
    toast('This puzzle has no label printer.');
    announce('This puzzle has no label printer.');
    return false;
  }
  if (hintsLeft() <= 0) {
    toast('Out of blank labels.');
    announce('No blank labels left.');
    return false;
  }
  state.desk.labels[id] = true;
  state.desk.hintsUsed += 1;
  // Bring the labeled piece to the front of the desk z-order so its
  // printed label (which now overflows the piece's own box — see the
  // .hint-label rule in styles.css) can't be covered by a neighboring
  // piece that happens to sit on top of it.
  state.desk.z[id] = ++state.desk.zTop;
  playSound('print');
  announce('Label printed: ' + item.label + '.');
  syncAll();
  persistGame();
  return true;
}

/* ── Hints system ─────────────────────────────────────────────────── */

export function openSettingsPanel() {
  if (!els.settingsPanel || !els.btnSettings) return;
  closeHintsPanel(); // only one panel open at a time
  els.settingsPanel.hidden = false;
  els.btnSettings.setAttribute('aria-expanded', 'true');
}

export function closeSettingsPanel() {
  if (!els.settingsPanel) return;
  els.settingsPanel.hidden = true;
  if (els.btnSettings) els.btnSettings.setAttribute('aria-expanded', 'false');
}

export function toggleSettingsPanel() {
  if (!els.settingsPanel) return;
  if (els.settingsPanel.hidden) openSettingsPanel(); else closeSettingsPanel();
}

export function openHintsPanel() {
  if (!els.hintsPanel || !els.btnHints) return;
  closeSettingsPanel(); // only one panel open at a time
  buildHintsPanel();
  els.hintsPanel.hidden = false;
  els.btnHints.setAttribute('aria-expanded', 'true');
  // Focus first enabled row button.
  var first = els.hintsPanel.querySelector('.hint-row-btn:not([disabled])');
  if (first) first.focus();
}

export function closeHintsPanel() {
  if (!els.hintsPanel) return;
  els.hintsPanel.hidden = true;
  if (els.btnHints) els.btnHints.setAttribute('aria-expanded', 'false');
}

export function toggleHintsPanel() {
  if (!els.hintsPanel) return;
  if (els.hintsPanel.hidden) openHintsPanel(); else closeHintsPanel();
}

export function buildHintsPanel() {
  var panel = els.hintsPanel;
  if (!panel) return;
  panel.innerHTML = '';
  var game = state.game;
  var hints = state.desk && state.desk.hints;
  var phase = game ? game.phase : null;
  var isOver = phase === 'won' || phase === 'lost';

  // H1 — Label Images
  var solvedGroupIds = game ? new Set(game.solved.map(function (s) { return s.groupId; })) : new Set();
  var imagePieces = game ? game.puzzle.items.filter(function (item) {
    return (item.zone === 'photo' || item.zone === 'rack' || item.zone === 'tubes')
      && item.info && item.info.title;
  }) : [];
  var h1Used = hints && hints.labels;
  var h1Disabled = !imagePieces.length;
  var h1Reason = h1Disabled ? 'No unidentified images in this puzzle.' : (h1Used ? 'Used' : '');
  addHintRow(panel, 'Label Images', 'Reveals the name of every image piece.', h1Used, h1Disabled && !h1Used, h1Reason, function () {
    closeHintsPanel();
    applyH1LabelImages();
  });

  // H2 — Seed the Trays
  var unsolvedCount = game ? game.puzzle.groups.length - game.solved.length : 0;
  var h2Used = hints && hints.seeds;
  var h2DisabledReason = unsolvedCount <= 1 ? 'Only one group left — every remaining piece belongs to it.' : '';
  addHintRow(panel, 'Seed the Trays', 'Places one piece from each unsolved group into its correct tray and pins it.', h2Used, !!h2DisabledReason && !h2Used, h2DisabledReason || (h2Used ? 'Used' : ''), function () {
    closeHintsPanel();
    applyH2SeedTrays();
  });

  // H3 — Reveal a Category
  var h3Used = hints && hints.category;
  addHintRow(panel, 'Reveal a Category', 'Shows the name of the lowest-tier unsolved group.', h3Used, false, h3Used ? 'Used' : '', function () {
    closeHintsPanel();
    applyH3RevealCategory();
  });
}

export function addHintRow(panel, name, desc, used, disabled, reason, onClick) {
  var row = document.createElement('div');
  row.className = 'hint-row' + (used ? ' hint-row-used' : '');
  row.setAttribute('role', 'menuitem');

  var info = document.createElement('div');
  info.className = 'hint-row-info';

  var nameEl = document.createElement('span');
  nameEl.className = 'hint-row-name';
  nameEl.textContent = name;
  info.appendChild(nameEl);

  var descEl = document.createElement('span');
  descEl.className = 'hint-row-desc';
  descEl.textContent = desc;
  info.appendChild(descEl);

  if (reason) {
    var reasonEl = document.createElement('span');
    reasonEl.className = 'hint-row-reason';
    reasonEl.textContent = reason;
    info.appendChild(reasonEl);
  }

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn hint-row-btn';
  btn.textContent = used ? 'Used' : 'Use';
  btn.disabled = used || disabled;
  btn.setAttribute('aria-disabled', String(used || disabled));
  if (!used && !disabled) btn.addEventListener('click', onClick);

  row.appendChild(info);
  row.appendChild(btn);
  panel.appendChild(row);
}

/* ── H1: Label Images ─────────────────────────────────────────────── */

export function applyH1LabelImages() {
  var game = state.game;
  var desk = state.desk;
  if (!game || !desk) return;
  if (desk.hints.labels) { toast('Labels already applied.'); return; }
  var imagePieces = game.puzzle.items.filter(function (item) {
    return (item.zone === 'photo' || item.zone === 'rack' || item.zone === 'tubes')
      && item.info && item.info.title;
  });
  if (!imagePieces.length) {
    toast('No unidentified images in this puzzle.');
    return;
  }
  desk.hints.labels = true;
  noteHintAfter(desk, game, 'labels');
  announce('Image labels revealed.');
  syncAll();
  persistGame();
}

/* ── H2: Seed the Trays ───────────────────────────────────────────── */

export function applyH2SeedTrays() {
  var game = state.game;
  var desk = state.desk;
  if (!game || !desk) return;
  if (desk.hints.seeds) { toast('Trays already seeded.'); return; }
  if (state.drag) return; // in-progress drag — ignore silently

  var solvedBoxes = new Set(game.solved.map(function (s) { return s.boxIndex; }));
  var unsolvedBoxes = [0, 1, 2, 3].filter(function (b) { return !solvedBoxes.has(b); });

  if (unsolvedBoxes.length <= 1) {
    toast('Only one group left — every remaining piece belongs to it.');
    return;
  }

  var solvedGroupIds = new Set(game.solved.map(function (s) { return s.groupId; }));
  var unsolvedGroups = game.puzzle.groups
    .filter(function (g) { return !solvedGroupIds.has(g.id); })
    .slice().sort(function (a, b) { return a.tier - b.tier; });

  // Pass 1: claim trays where a group's piece is already staged there.
  var claimedTray = {};   // groupId -> boxIndex
  var claimedBoxes = new Set();
  var pinnedPieces = {};  // itemId -> true (just mark; actual box from staging)

  unsolvedGroups.forEach(function (group) {
    for (var ii = 0; ii < group.itemIds.length; ii++) {
      var itemId = group.itemIds[ii];
      var cell = game.cellOfItem(itemId);
      if (!cell) continue;
      if (solvedBoxes.has(cell.box)) continue;
      if (claimedBoxes.has(cell.box)) continue;
      claimedTray[group.id] = cell.box;
      claimedBoxes.add(cell.box);
      pinnedPieces[itemId] = cell.box;
      break;
    }
  });

  // Pass 2: assign remaining groups to remaining boxes in tier order.
  var remainingBoxes = unsolvedBoxes.filter(function (b) { return !claimedBoxes.has(b); });
  var remainingGroups = unsolvedGroups.filter(function (g) { return claimedTray[g.id] === undefined; });
  remainingGroups.forEach(function (group, i) {
    if (i < remainingBoxes.length) {
      claimedTray[group.id] = remainingBoxes[i];
      claimedBoxes.add(remainingBoxes[i]);
    }
  });

  // Build reverse map: boxIndex -> groupId
  var groupByBox = {};
  Object.keys(claimedTray).forEach(function (gid) { groupByBox[claimedTray[gid]] = gid; });

  // Pass 3: evict staged, unpinned pieces that are in the wrong tray.
  var evicted = 0;
  for (var b = 0; b < BOX_COUNT; b++) {
    if (!groupByBox[b]) continue;
    var targetGroupId = groupByBox[b];
    for (var s = 0; s < SLOT_COUNT; s++) {
      var occupantId = game.staging[b][s];
      if (!occupantId) continue;
      if (pinnedPieces[occupantId] !== undefined) continue; // already pinned by pass 1
      var occupantGroup = groupOfItem(game.puzzle, occupantId);
      if (occupantGroup && occupantGroup.id === targetGroupId) continue; // belongs here
      game.unstage(occupantId);
      settleOnDesk(occupantId, null, null, null);
      evicted++;
    }
  }
  if (evicted > 0) {
    toast(evicted + ' piece' + (evicted === 1 ? '' : 's') + ' returned to the desk.');
  }

  // Pass 4: for groups lacking a pin, pick a random desk piece and stage + pin it.
  unsolvedGroups.forEach(function (group) {
    var trayBox = claimedTray[group.id];
    if (trayBox === undefined) return;
    var hasPinned = group.itemIds.some(function (iid) { return pinnedPieces[iid] !== undefined; });
    if (hasPinned) return;
    var deskPieces = group.itemIds.filter(function (iid) { return pieceLocation(iid).kind === 'desk'; });
    if (!deskPieces.length) return;
    var pick = deskPieces[Math.floor(Math.random() * deskPieces.length)];
    var slot = game.firstEmptySlot(trayBox);
    if (slot < 0) return;
    var result = game.stageToSlot(pick, trayBox, slot);
    if (result === 'staged' || result === 'moved') {
      pinnedPieces[pick] = trayBox;
    }
  });

  // Apply pins to desk.hints.pinned.
  Object.keys(pinnedPieces).forEach(function (iid) {
    desk.hints.pinned[iid] = pinnedPieces[iid];
  });

  desk.hints.seeds = true;
  noteHintAfter(desk, game, 'seeds');
  announce('Trays seeded with one piece from each group.');
  syncAll();
  persistGame();
}

/* How many groups were solved when a hint was first used (class stats,
   stats-core.js guessDetailFromSave). Set once, never overwritten. */
function noteHintAfter(desk, game, kind) {
  if (!desk.hints.after || typeof desk.hints.after !== 'object') desk.hints.after = {};
  if (typeof desk.hints.after[kind] !== 'number') desk.hints.after[kind] = game.solved.length;
}

/* ── H3: Reveal a Category ────────────────────────────────────────── */

export function applyH3RevealCategory() {
  var game = state.game;
  var desk = state.desk;
  if (!game || !desk) return;
  if (desk.hints.category) { toast('Category already revealed.'); return; }

  var solvedGroupIds = new Set(game.solved.map(function (s) { return s.groupId; }));
  var unsolvedGroups = game.puzzle.groups
    .filter(function (g) { return !solvedGroupIds.has(g.id); })
    .slice().sort(function (a, b) { return a.tier - b.tier; });

  if (!unsolvedGroups.length) {
    toast('All groups are solved.');
    return;
  }

  var lowest = unsolvedGroups[0];
  desk.hints.category = true;
  desk.hints.revealedGroupId = lowest.id;
  noteHintAfter(desk, game, 'category');
  announce('One group is: ' + lowest.name);
  syncRevealNote();
  persistGame();
}

export function syncRevealNote() {
  var note = els.revealNote;
  if (!note) return;
  var desk = state.desk;
  if (!desk || !desk.hints || !desk.hints.revealedGroupId) {
    note.hidden = true;
    note.textContent = '';
    return;
  }
  var game = state.game;
  if (!game) { note.hidden = true; return; }
  var group = game.puzzle.groups.find(function (g) { return g.id === desk.hints.revealedGroupId; });
  if (!group) { note.hidden = true; return; }
  var solved = game.solved.some(function (s) { return s.groupId === group.id; });
  note.hidden = false;
  note.className = 'reveal-note' + (solved ? ' reveal-note-solved' : '');
  note.innerHTML = '';
  var label = document.createElement('span');
  label.className = 'reveal-note-label';
  label.textContent = 'One group is:';
  var name = document.createElement('strong');
  name.textContent = group.name;
  note.appendChild(label);
  note.appendChild(document.createTextNode(' '));
  note.appendChild(name);
  if (solved) {
    var check = document.createElement('span');
    check.className = 'reveal-note-check';
    check.textContent = ' ✓';
    check.setAttribute('aria-label', 'solved');
    note.appendChild(check);
  }
}

/* ── Dragging ─────────────────────────────────────────────────────── */

/* ── Dragging (Pointer Events, handlers bound ONCE in init) ─────── */

export function forceEndStaleDrag() {
  var d = state.drag;
  if (!d) return;
  if (d.hotEl) d.hotEl.classList.remove('drop-hot');
  d.el.classList.remove('is-dragging');
  state.drag = null;
  if (d.isFilm) settleOnWall(d.id, null, d.wallRect);
  else settleOnDesk(d.id, null, null, null);
  syncAll();
  persistGame();
}

export function onPointerDown(ev) {
  document.body.classList.add('pointer-input'); // mouse/touch: hide the keyboard focus ring on pieces
  // Dev layout mode: machines are draggable instead of pieces.
  if (state.layoutMode && state._layoutPointerDown && state._layoutPointerDown(ev)) return;

  if (!state.game || state.game.phase !== 'playing') return;
  var pieceEl = ev.target.closest ? ev.target.closest('.piece') : null;
  if (!pieceEl) return;

  // A stale drag session (missed pointerup) must never wedge the game.
  if (state.drag) forceEndStaleDrag();

  var id = pieceEl.dataset.itemId;
  var loc = pieceLocation(id);
  if (loc.kind === 'tray' && loc.locked) return;

  // Pinned pieces (H2 hint) can't be dragged: a click lifts them to the
  // middle of the screen for a close look instead.
  if (state.desk && state.desk.hints && state.desk.hints.pinned && state.desk.hints.pinned[id] !== undefined) {
    ev.preventDefault();
    openPinnedInspect(id);
    return;
  }

  ev.preventDefault();
  pieceEl.focus({ preventScroll: true, focusVisible: false }); // a mouse/touch grab: no keyboard focus ring
  try { pieceEl.setPointerCapture(ev.pointerId); } catch (e) { /* stale pointer id — document handlers still track */ }

  var playRect = els.playArea.getBoundingClientRect();
  var r = pieceEl.getBoundingClientRect();
  var cx = r.left - playRect.left + r.width / 2;
  var cy = r.top - playRect.top + r.height / 2;
  var px = ev.clientX - playRect.left;
  var py = ev.clientY - playRect.top;

  var item = itemById(id);
  var wasStaged = loc.kind === 'tray';
  var wasDocked = loc.kind === 'scope';
  var wasWall = loc.kind === 'wall';
  var wallRect = rectRel(els.xrayRail);
  state.desk.z[id] = ++state.desk.zTop;

  state.drag = {
    id: id,
    el: pieceEl,
    pointerId: ev.pointerId,
    offX: px - cx,
    offY: py - cy,
    playRect: playRect,
    wasStaged: wasStaged,
    wasDocked: wasDocked,
    wasWall: wasWall,
    isFilm: item.zone === 'tubes',
    isSlide: item.zone === 'rack',
    wallRect: wallRect,
    wallY: wallRect.top + r.height / 2,
    filmHalfW: r.width / 2,
    rects: {
      desk: rectRel(els.deskSurface),
      stage: hasMachine('scope') ? rectRel(els.scopeStage) : NEVER_RECT,
      printer: NEVER_RECT,
      trays: trayEls.map(function (t) { return rectRel(t); }),
      slots: slotEls.map(function (row) { return row.map(function (s) { return rectRel(s); }); }),
    },
    hotEl: null,
  };

  pieceEl.classList.add('is-dragging');
  // Restore full desk size immediately so the grabbed piece doesn't
  // animate at slot-scale while flying across the board.
  pieceEl.style.removeProperty('--slot-scale');
  pieceEl.style.setProperty('--rot', '0deg');
  if (item.zone === 'rack') {
    var dk = state.drag.rects.desk;
    useBackdropRefraction();
    pieceEl._rfShift = null;
    setRefraction(pieceEl, 0);
    pieceEl.style.setProperty('--rf-w', dk.width + 'px');
    pieceEl.style.setProperty('--rf-h', dk.height + 'px');
    setRefractOrigin(pieceEl, dk, cx, cy);
  }
  pieceEl.style.zIndex = String(10 + state.desk.z[id]);
  pieceEl.style.left = cx + 'px';
  pieceEl.style.top = cy + 'px';

  // Pickup side effects AFTER the drag session exists, so the engine's
  // change → syncAll pass skips this piece instead of repositioning it.
  if (wasStaged) state.game.unstage(id);
  if (wasDocked) { state.desk.scope = null; scopePreview = id; scopeUnder = null; renderScopeView(); }

}

export function dragPoint(ev) {
  var d = state.drag;
  return {
    x: ev.clientX - d.playRect.left - d.offX,
    y: ev.clientY - d.playRect.top - d.offY,
  };
}

export function onPointerMove(ev) {
  if (state.layoutDrag) { if (state._layoutPointerMove) state._layoutPointerMove(ev); return; }
  var d = state.drag;
  if (!d || ev.pointerId !== d.pointerId) return;
  ev.preventDefault();
  var p = dragPoint(ev);
  // Films follow the cursor anywhere too; dropped away from a tray, they go back up onto the rail.
  d.el.style.left = p.x + 'px';
  d.el.style.top = p.y + 'px';
  // A lifted slide's glint slides across the glass as it moves, and the slide
  // swings a little with sideways speed, like one held by its edge.
  if (d.isSlide) {
    if (d.playRect.width) d.el.style.setProperty('--gx', clamp(p.x / d.playRect.width, 0, 1).toFixed(3));
    setRefractOrigin(d.el, d.rects.desk, p.x, p.y);
    if (d.lastX != null) d.swingTo = clamp((ev.clientX - d.lastX) * 0.5, -10, 10);
    d.lastX = ev.clientX;
    if (!d.swingLoop) startSwing(d);
  }
  updateDropHot(p.x, p.y);
  if (d.isFilm) updateFilmLighting(); // light-through follows the drag live
}

/* The held slide's swing eases toward the drag's sideways speed and settles
   back to level when the pointer stops. Ends with the drag (the drop resets --rot). */
function startSwing(d) {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  d.swing = 0; d.swingTo = d.swingTo || 0; d.swingLoop = true;
  (function step() {
    if (state.drag !== d) return;
    d.swing += (d.swingTo - d.swing) * 0.25;
    d.swingTo *= 0.85;
    d.el.style.setProperty('--rot', d.swing.toFixed(2) + 'deg');
    setRefraction(d.el, d.swing);
    requestAnimationFrame(step);
  })();
}

/* Fake refraction through the tilted glass. The swing angle stands in for the
   glass's tilt, and a thin plate shifts what is behind it sideways by
   thickness * sin(angle) * (1 - 1/n) (Snell's law, small-angle form; n = 1.52
   for slide glass). A real slide is 1 mm thick, which would shift nothing you
   could see, so REFRACT_DEPTH is an exaggerated "thickness" in pixels: about
   6 px at the full 10 degree swing. The shift moves .slide-refract, a copy of
   the bench drawn inside the glass and lined up with the real one, so the
   bench seen through the slide jumps sideways at the glass edges. Level glass
   (swing 0) shows no copy at all. One number per frame, no per-pixel work. */
var GLASS_N = 1.52, REFRACT_DEPTH = 110;
export function refractShift(deg) {
  return REFRACT_DEPTH * Math.sin(deg * Math.PI / 180) * (1 - 1 / GLASS_N);
}
function setRefraction(el, deg) {
  var sh = refractShift(deg), txt = sh.toFixed(2);
  if (txt === el._rfShift) return; // nothing changed this frame
  el._rfShift = txt;
  el.style.setProperty('--rf-shift', txt + 'px');
  el.style.setProperty('--rf-a', Math.min(1, Math.abs(sh) / 1.5).toFixed(3));
  el.style.setProperty('--rf-bl', Math.max(0, sh).toFixed(2) + 'px');
  el.style.setProperty('--rf-br', Math.max(0, -sh).toFixed(2) + 'px');
  if (refractOffset) refractOffset.setAttribute('dx', txt);
}

/* Chromium can run an SVG filter on the backdrop (backdrop-filter: url()), so
   there the glass shifts what is really behind it (bench, trays, other pieces)
   with one feOffset whose dx is the shift; the unshifted backdrop fills the
   strip the shift uncovers, which leaves the doubled edge real glass shows.
   Other browsers get the bench copy instead, kept to that edge strip so it
   never hides a piece under the slide. */
var refractOffset = null;
function useBackdropRefraction() {
  if (refractOffset) return true;
  var ua = navigator.userAgentData;
  if (!ua || !ua.brands || !ua.brands.some(function (b) { return b.brand === 'Chromium'; })) return false;
  var NS = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  svg.innerHTML = '<filter id="slide-refract-f" color-interpolation-filters="sRGB">'
    + '<feOffset in="SourceGraphic" dx="0" dy="0" result="shifted"/>'
    + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="shifted"/></feMerge></filter>';
  document.body.appendChild(svg);
  refractOffset = svg.querySelector('feOffset');
  document.documentElement.classList.add('rf-svg');
  return true;
}
/** Lines the bench copy up with the real bench for a slide centered at (x, y) in play-area pixels. */
function setRefractOrigin(el, desk, x, y) {
  el.style.setProperty('--rf-l', (desk.left - x).toFixed(1) + 'px');
  el.style.setProperty('--rf-t', (desk.top - y).toFixed(1) + 'px');
  el.style.setProperty('--rf-ox', (x - desk.left).toFixed(1) + 'px');
  el.style.setProperty('--rf-oy', (y - desk.top).toFixed(1) + 'px');
}

export function updateDropHot(x, y) {
  var d = state.drag;
  var c = classifyDrop(classifyInput(d, x, y));
  var hot = null;
  if (c.kind === 'slot' || c.kind === 'tray-full') hot = trayEls[c.box];
  else if (c.kind === 'scope') hot = els.scopeStage;
  if (d.hotEl && d.hotEl !== hot) d.hotEl.classList.remove('drop-hot');
  if (hot && d.hotEl !== hot) hot.classList.add('drop-hot');
  d.hotEl = hot;
  if (itemById(d.id).zone === 'rack') scopeTrack(d);
  else if (hasMachine('scope') && nearScopeLight(d.el)) renderScopeView();
}

export function onPointerUp(ev) {
  if (state.layoutDrag) { state.layoutDrag = null; return; }
  var d = state.drag;
  if (!d || ev.pointerId !== d.pointerId) return;
  var p = dragPoint(ev);
  if (d.hotEl) d.hotEl.classList.remove('drop-hot');
  d.el.classList.remove('is-dragging');
  state.drag = null;
  applyDrop(d, p.x, p.y);
  syncAll();
  if (itemById(d.id).zone === 'rack') scopeSettle(d.id);
  persistGame();
}

export function onPointerCancel(ev) {
  if (state.layoutDrag) { state.layoutDrag = null; return; }
  var d = state.drag;
  if (!d || ev.pointerId !== d.pointerId) return;
  if (d.hotEl) d.hotEl.classList.remove('drop-hot');
  d.el.classList.remove('is-dragging');
  state.drag = null;
  if (d.isFilm) settleOnWall(d.id, null, d.wallRect);
  else settleOnDesk(d.id, null, null, d.rects.desk);
  syncAll();
  if (itemById(d.id).zone === 'rack') scopeSettle(d.id);
  persistGame();
}

/**
 * PURE drop classifier — no DOM, no globals. Given the drop point, the
 * cached target rects, and current occupancy, decide what a drop means.
 * returns: {kind:'slot',box,slot} | {kind:'tray-locked'|'tray-full',box}
 *   | {kind:'scope'|'scope-wrong'}  (an occupied stage still takes the slide)
 *   | {kind:'printer'} | {kind:'desk'}
 */
export function classifyDrop(input) {
  for (var b = 0; b < input.rects.trays.length; b++) {
    if (!pointIn(input.rects.trays[b], input.x, input.y)) continue;
    if (input.lockedBoxes[b]) return { kind: 'tray-locked', box: b };
    var slot = -1;
    for (var s = 0; s < input.rects.slots[b].length; s++) {
      if (pointIn(input.rects.slots[b][s], input.x, input.y) && input.staging[b][s] === null) {
        slot = s;
        break;
      }
    }
    if (slot < 0) slot = input.staging[b].indexOf(null);
    if (slot < 0) return { kind: 'tray-full', box: b };
    return { kind: 'slot', box: b, slot: slot };
  }
  if (pointIn(input.rects.stage, input.x, input.y)) {
    if (input.zone !== 'rack') return { kind: 'scope-wrong' };
    // An occupied stage takes the new slide; applyDrop moves the old one off.
    return { kind: 'scope' };
  }
  if (pointIn(input.rects.printer, input.x, input.y)) {
    return { kind: 'printer' };
  }
  return { kind: 'desk' };
}

/** Assemble classifyDrop's input from the live drag session + game state. */
export function classifyInput(d, x, y) {
  var game = state.game;
  return {
    x: x,
    y: y,
    rects: d.rects,
    zone: itemById(d.id).zone,
    itemId: d.id,
    lockedBoxes: [0, 1, 2, 3].map(function (b) { return game.isBoxLocked(b); }),
    staging: game.staging,
    scope: state.desk.scope,
  };
}

/** Apply a classified drop's side effects (engine, machines, sounds, aria). */
export function applyDrop(d, x, y) {
  var game = state.game;
  var id = d.id;
  var item = itemById(id);
  var c = classifyDrop(classifyInput(d, x, y));

  switch (c.kind) {
    case 'slot': {
      var result = game.stageToSlot(id, c.box, c.slot);
      if (result === 'staged' || result === 'moved') {
        pieceSound(item.zone, 'drop');
        announce(item.label + ' placed in ' + TRAY_NAMES[c.box] + ', slot ' + (c.slot + 1) + '.');
      } else {
        settleOnDesk(id, x, y, d.rects.desk);
      }
      return;
    }
    case 'tray-locked':
      toast('That tray is locked.');
      break;
    case 'tray-full':
      toast('Tray ' + String.fromCharCode(65 + c.box) + ' is full.');
      break;
    case 'scope':
      var prev = state.desk.scope;
      state.desk.scope = id;
      if (prev && prev !== id) bumpOffStage(prev, d.rects.stage, d.rects.desk);
      playSound('dock-glass');
      announce('On the microscope: ' + revealText(item));
      return;
    case 'scope-wrong':
      toast('Only slides go on the microscope stage.');
      break;
    case 'printer':
      toast("The printer's out of ink — try the Hints menu.");
      break;
    case 'desk':
      if (item.zone === 'tubes') settleOnWall(id, x, d.wallRect);
      else settleOnDesk(id, x, y, d.rects.desk);
      pieceSound(item.zone, 'drop');
      if (d.wasStaged || d.wasDocked) {
        announce(item.zone === 'tubes' ? item.label + ' returned to the X-ray rail.' : item.label + ' returned to the desk.');
      }
      return;
  }

  // Rejected drops (locked/full/wrong/occupied) settle back onto the desk.
  settleOnDesk(id, x, y, d.rects.desk);
}

/** The slide a new one replaced on the microscope: it lands on the desk at a
    random spot near the microscope (a different one each time). */
function bumpOffStage(id, stageRect, deskRect) {
  var cx = (stageRect.left + stageRect.right) / 2, cy = (stageRect.top + stageRect.bottom) / 2;
  var a = Math.random() * Math.PI * 2, r = 90 + Math.random() * 70;
  settleOnDesk(id, cx + Math.cos(a) * r, Math.max(deskRect.top + 20, cy + Math.abs(Math.sin(a)) * r), deskRect);
  state.desk.z[id] = ++state.desk.zTop;
  pieceSound('rack', 'drop');
}

/** Park a piece on the desk. Pass x/y = null to keep its stored spot. */
export function settleOnDesk(id, x, y, deskRect) {
  if (itemById(id).zone === 'tubes') {
    settleOnWall(id, x, rectRel(els.xrayRail));
    return;
  }
  if (x !== null && y !== null && deskRect) {
    var fx = clamp((x - deskRect.left) / deskRect.width, 0.04, 0.96);
    var fy = clamp((y - deskRect.top) / deskRect.height, 0.06, 0.94);
    state.desk.pos[id] = { fx: fx, fy: fy };
  }
  var item = itemById(id);
  state.desk.rot[id] = item.zone === 'tubes' ? 0 : -7 + Math.random() * 14;
}

export function settleOnWall(id, x, wallRect) {
  var rect = wallRect || rectRel(els.xrayRail);
  var p = state.desk.pos[id] || { fx: 0.2, fy: 0.5 };
  var nextX = x === null || x === undefined ? rect.left + p.fx * rect.width : x;
  state.desk.pos[id] = {
    fx: clamp((nextX - rect.left) / rect.width, 0.08, 0.92),
    fy: 0.5,
  };
  state.desk.rot[id] = 0;
}

/* ── Keyboard controls ────────────────────────────────────────────── */

/* ── Keyboard controls (bound ONCE on document) ─────────────────── */

export function onKeyDown(ev) {
  if (ev.key === 'Tab' || ev.key.indexOf('Arrow') === 0) document.body.classList.remove('pointer-input');
  if (ev.key === 'Escape' && els.overlayResults && !els.overlayResults.hidden && (!els.overlayStats || els.overlayStats.hidden)) {
    ev.preventDefault(); closeResultsOverlay(); return;
  }
  if (ev.key === 'Escape' && !els.overlayHelp.hidden) {
    closeClueGuide();
    return;
  }
  if (ev.key === 'Escape' && els.settingsPanel && !els.settingsPanel.hidden) {
    closeSettingsPanel();
    if (els.btnSettings) els.btnSettings.focus();
    return;
  }
  // Peek overlay Esc close.
  if (ev.key === 'Escape' && inspect) {
    ev.preventDefault();
    closePinnedInspect();
    return;
  }
  if (ev.key === 'Escape' && peekOverlay && !peekOverlay.hidden) {
    closePinnedPeek();
    return;
  }
  // Hints panel Esc close.
  if (ev.key === 'Escape' && els.hintsPanel && !els.hintsPanel.hidden) {
    closeHintsPanel();
    if (els.btnHints) els.btnHints.focus();
    return;
  }
  if (!state.game || state.game.phase !== 'playing') return;
  if (!els.overlayHelp.hidden || !els.overlayResults.hidden || (els.settingsPanel && !els.settingsPanel.hidden) || (peekOverlay && !peekOverlay.hidden)) return;
  // Hints panel L key: toggle from anywhere during play (before piece-focus check).
  if (ev.key === 'l' || ev.key === 'L') {
    ev.preventDefault();
    toggleHintsPanel();
    return;
  }

  var active = document.activeElement;
  if (!active || !active.classList || !active.classList.contains('piece')) return;
  var id = active.dataset.itemId;
  var item = itemById(id);
  var loc = pieceLocation(id);
  if (loc.kind === 'tray' && loc.locked) return;

  // Piece-action keys for pinned pieces (H2 hint) — mirrors the pointer guard:
  // V (or Enter/Space) lifts the piece up for a close look; nothing moves it.
  if (state.desk && state.desk.hints && state.desk.hints.pinned && state.desk.hints.pinned[id] !== undefined) {
    if (ev.key === 'v' || ev.key === 'V' || ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      openPinnedInspect(id);
    } else {
      toast('That piece is pinned by a hint.');
    }
    return;
  }

  if (ev.key.length === 1 && ev.key >= '1' && ev.key <= '4') {
    ev.preventDefault();
    sendToTray(id, Number(ev.key) - 1);
  } else if (ev.key === '0' || ev.key === 'Backspace') {
    ev.preventDefault();
    returnToDesk(id);
  } else if (ev.key === 'v' || ev.key === 'V') {
    ev.preventDefault();
    viewOnMachine(id, item);
  } else if (ev.key.indexOf('Arrow') === 0) {
    ev.preventDefault();
    var p = state.desk.pos[id];
    if (loc.kind === 'wall') {
      if (ev.key === 'ArrowLeft') p.fx = clamp(p.fx - 0.025, 0.08, 0.92);
      if (ev.key === 'ArrowRight') p.fx = clamp(p.fx + 0.025, 0.08, 0.92);
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') return;
    } else if (loc.kind === 'desk') {
      if (ev.key === 'ArrowLeft') p.fx = clamp(p.fx - 0.025, 0.04, 0.96);
      if (ev.key === 'ArrowRight') p.fx = clamp(p.fx + 0.025, 0.04, 0.96);
      if (ev.key === 'ArrowUp') p.fy = clamp(p.fy - 0.035, 0.06, 0.94);
      if (ev.key === 'ArrowDown') p.fy = clamp(p.fy + 0.035, 0.06, 0.94);
    } else {
      return;
    }
    syncPieces();
    persistGame();
  }
}

export function sendToTray(id, b) {
  var game = state.game;
  var item = itemById(id);
  if (game.isBoxLocked(b)) {
    announce(TRAY_NAMES[b] + ' is locked.');
    toast('That tray is locked.');
    return;
  }
  var slot = game.firstEmptySlot(b);
  if (slot < 0) {
    announce(TRAY_NAMES[b] + ' is full.');
    toast('Tray ' + String.fromCharCode(65 + b) + ' is full.');
    return;
  }
  if (state.desk.scope === id) { state.desk.scope = null; renderScopeView(); }
  var result = game.stageToSlot(id, b, slot);
  if (result === 'staged' || result === 'moved') {
    pieceSound(item.zone, 'drop');
    announce(item.label + ' placed in ' + TRAY_NAMES[b] + ', slot ' + (slot + 1) + '.');
    state.pieceEls[id].focus({ preventScroll: true });
  }
  syncAll();
  persistGame();
}

export function returnToDesk(id) {
  var game = state.game;
  var item = itemById(id);
  var loc = pieceLocation(id);
  if (loc.kind === 'tray') {
    game.unstage(id); // change event syncs + persists
  } else if (loc.kind === 'scope') {
    state.desk.scope = null;
    renderScopeView();
  } else if (loc.kind === 'wall') {
    settleOnWall(id, null, rectRel(els.xrayRail));
    announce(item.label + ' is on the X-ray rail.');
    state.pieceEls[id].focus({ preventScroll: true });
    syncAll();
    persistGame();
    return;
  } else {
    return;
  }
  pieceSound(item.zone, 'drop');
  announce(item.label + ' returned to the desk.');
  state.pieceEls[id].focus({ preventScroll: true });
  syncAll();
  persistGame();
}

export function viewOnMachine(id, item) {
  if (item.zone === 'rack' && !hasMachine('scope')) { announce('This puzzle has no microscope.'); return; }
  if (item.zone === 'tubes' && !hasMachine('lightbox')) { announce('This puzzle has no light box.'); return; }
  if (item.zone === 'rack') {
    if (state.game.isStaged(id)) state.game.unstage(id);
    var was = state.desk.scope;
    state.desk.scope = id; // replaces any current slide (it returns to its desk spot)
    scopeFocusIn(id, was);
    playSound('dock-glass');
    announce('On the microscope: ' + revealText(item));
  } else if (item.zone === 'tubes') {
    // Films stay on the wall rail; V slides the film to the lightbox center.
    if (state.game.isStaged(id)) state.game.unstage(id);
    var lr = rectRel(els.lightboxScreen);
    var wr = rectRel(els.xrayRail);
    state.desk.pos[id] = { fx: clamp((lr.cx - wr.left) / wr.width, 0.08, 0.92), fy: 0.5 };
    state.desk.rot[id] = 0;
    state.desk.z[id] = ++state.desk.zTop;
    playSound('film-rustle');
    announce('On the light box: ' + revealText(item));
  } else {
    announce(item.label + ' reads directly — no machine needed.');
    return;
  }
  state.pieceEls[id].focus({ preventScroll: true });
  syncAll();
  persistGame();
}

/* ── Peek overlay ─────────────────────────────────────────────────── */

var peekOverlay = null; // module-private peek overlay DOM element

/* ════════════════════════════════════════════════════════════════════
 * PEEK OVERLAY — read-only viewer for hint-pinned slides and films.
 * The piece stays in its tray; no engine state is touched.
 * ════════════════════════════════════════════════════════════════════ */

/* ════════════════════════════════════════════════════════════════════
 * INSPECT — a click on a hint-pinned piece lifts a copy of it to the middle
 * of the screen, as large as fits, over a dimmed backdrop. A click anywhere
 * (or Escape) sends it back down into its tray slot. The real piece never
 * moves and no engine state is touched.
 * ════════════════════════════════════════════════════════════════════ */

var inspect = null;   // { id, el, clone, back, k }

function inspectReduced() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export function openPinnedInspect(id) {
  if (inspect) return;
  var el = state.pieceEls && state.pieceEls[id];
  var item = itemById(id);
  if (!el || !el.animate || !item) return;
  var r0 = el.getBoundingClientRect();
  if (r0.width < 2 || r0.height < 2) return;
  var vw = window.innerWidth, vh = window.innerHeight;

  var back = document.createElement('div');
  back.className = 'inspect-backdrop';
  document.body.appendChild(back);
  var node, openFrame, homeFrame;

  if (item.zone === 'rack' || item.zone === 'tubes') {
    // Slides open what the microscope shows; films open the lit film. The
    // view grows out of the piece and shrinks back into it.
    var side = Math.round(Math.min(vw * 0.86, vh * 0.78));
    node = document.createElement('div');
    node.className = 'inspect-view ' + (item.zone === 'rack' ? 'is-scope' : 'is-film');
    node.style.width = node.style.height = side + 'px';
    node.style.left = Math.round((vw - side) / 2) + 'px';
    node.style.top = Math.round((vh - side) / 2) + 'px';
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', revealText(item));
    if (item.zone === 'rack') {
      var cv = document.createElement('canvas');
      node.appendChild(cv);
      back.appendChild(node);
      requestAnimationFrame(function () {
        renderPeekScopeCanvas(item, cv, node, function () { return !!inspect && inspect.node === node; });
      });
    } else {
      if (item.info && item.info.image) node.style.backgroundImage = 'url("' + item.info.image + '")';
      else node.textContent = item.label;
      back.appendChild(node);
    }
    openFrame = { translate: '0 0', scale: '1', opacity: 1 };
    homeFrame = function (r) {
      return { translate: (r.left + r.width / 2 - vw / 2) + 'px ' + (r.top + r.height / 2 - vh / 2) + 'px',
               scale: String(Math.max(r.width, r.height) / side), opacity: 0.4 };
    };
  } else {
    // Photos and notes: a copy of the piece itself lifts to the middle.
    node = el.cloneNode(true);
    node.removeAttribute('id');
    node.removeAttribute('tabindex');
    Array.prototype.forEach.call(node.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
    node.setAttribute('aria-hidden', 'true');
    node.classList.remove('is-dragging');
    node.classList.add('inspect-piece');
    node.style.left = (r0.left + r0.width / 2) + 'px';
    node.style.top = (r0.top + r0.height / 2) + 'px';
    node.style.zIndex = '';
    back.appendChild(node);
    // Line the copy up exactly over the piece (CSS transforms can shift it a hair).
    var r1 = node.getBoundingClientRect();
    node.style.left = (parseFloat(node.style.left) + (r0.left - r1.left)) + 'px';
    node.style.top = (parseFloat(node.style.top) + (r0.top - r1.top)) + 'px';
    var homeRect = node.getBoundingClientRect();
    // As large as fits the screen with a margin, then measure where that lands.
    var k = Math.min(vw * 0.84 / r0.width, vh * 0.8 / r0.height, 10);
    node.style.scale = String(k);
    var r2 = node.getBoundingClientRect();
    node.style.scale = '';
    openFrame = { translate: (vw / 2 - (r2.left + r2.width / 2)) + 'px ' + (vh / 2 - (r2.top + r2.height / 2)) + 'px', scale: String(k) };
    homeFrame = function (r) {
      return { translate: (r.left + r.width / 2 - (homeRect.left + homeRect.width / 2)) + 'px ' +
                          (r.top + r.height / 2 - (homeRect.top + homeRect.height / 2)) + 'px', scale: '1' };
    };
  }

  el.style.visibility = 'hidden';
  inspect = { id: id, el: el, node: node, back: back, openFrame: openFrame, homeFrame: homeFrame };
  back.addEventListener('click', closePinnedInspect);

  var calm = inspectReduced();
  back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: calm ? 120 : 320, easing: 'ease-out', fill: 'both' });
  node.animate([homeFrame(r0), openFrame],
    { duration: calm ? 0 : 460, easing: 'cubic-bezier(.2,.9,.25,1)', fill: 'forwards' });
}

export function closePinnedInspect() {
  if (!inspect) return;
  var cur = inspect;
  inspect = null;
  var done = function () {
    cur.el.style.visibility = '';
    if (cur.back.parentNode) cur.back.parentNode.removeChild(cur.back);
  };
  if (inspectReduced()) { done(); return; }
  // The piece may have moved under us (scroll, resize): go back to where it is now.
  var home = cur.homeFrame(cur.el.getBoundingClientRect());
  cur.node.getAnimations().forEach(function (a) { a.cancel(); });
  cur.back.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease-in', fill: 'forwards' });
  var a = cur.node.animate([cur.openFrame, home], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  a.finished.then(done, done);
}

/** Build (once) and show the peek overlay for a pinned rack or tubes piece. */
export function openPinnedPeek(id, item) {
  // Lazily create the overlay DOM the first time.
  if (!peekOverlay) {
    var ov = document.createElement('div');
    ov.className = 'overlay overlay-peek';
    ov.id = 'overlay-peek';
    ov.hidden = true;

    var card = document.createElement('div');
    card.className = 'overlay-card peek-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'peek-caption');
    card.setAttribute('tabindex', '-1');

    var viewerWrap = document.createElement('div');
    viewerWrap.className = 'peek-viewer-wrap';
    viewerWrap.id = 'peek-viewer-wrap';
    card.appendChild(viewerWrap);

    var caption = document.createElement('p');
    caption.className = 'peek-caption';
    caption.id = 'peek-caption';
    card.appendChild(caption);

    var actions = document.createElement('div');
    actions.className = 'overlay-actions';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-primary';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', closePinnedPeek);
    actions.appendChild(closeBtn);
    card.appendChild(actions);

    ov.appendChild(card);
    document.body.appendChild(ov);
    ov.addEventListener('click', function (ev) { if (ev.target === ov) closePinnedPeek(); });
    peekOverlay = ov;
  }

  var wrap = document.getElementById('peek-viewer-wrap');
  var captionEl = document.getElementById('peek-caption');
  wrap.innerHTML = '';

  // Build caption from label + optional info.title.
  var captionParts = [item.label];
  if (item.info && item.info.title && item.info.title !== item.label) captionParts.push(item.info.title);
  captionEl.textContent = captionParts.join(' — ');

  if (item.zone === 'rack') {
    // Scope-style viewer — same canvas rendering as renderScopeView().
    var scopeWrap = document.createElement('div');
    scopeWrap.className = 'peek-scope-wrap';
    var peekCanvas = document.createElement('canvas');
    peekCanvas.className = 'peek-canvas';
    peekCanvas.setAttribute('aria-label', 'Microscope view');
    scopeWrap.appendChild(peekCanvas);
    wrap.appendChild(scopeWrap);
    peekOverlay.hidden = false;
    // Defer rendering until the wrap has layout dimensions.
    requestAnimationFrame(function () { renderPeekScopeCanvas(item, peekCanvas, scopeWrap); });
  } else {
    // Film lightbox viewer — same lit layer as in buildPieces() for tubes.
    var filmWrap = document.createElement('div');
    filmWrap.className = 'peek-film-wrap';
    var litDiv = document.createElement('div');
    litDiv.className = 'peek-film-lit';
    if (item.info && item.info.image) {
      litDiv.classList.add('has-image');
      litDiv.style.backgroundImage = 'url("' + item.info.image + '")';
    } else {
      var litLbl = document.createElement('span');
      litLbl.className = 'film-lit-label';
      litLbl.textContent = item.label;
      litDiv.appendChild(litLbl);
    }
    filmWrap.appendChild(litDiv);
    wrap.appendChild(filmWrap);
    peekOverlay.hidden = false;
  }

  // Remember which piece gets focus back on close.
  peekOverlay.dataset.returnFocusId = id;
  var card2 = peekOverlay.querySelector('.peek-card');
  if (card2) setTimeout(function () { card2.focus(); }, 40);
}

/** Draw the scope view for the peek overlay, retrying until the source is ready. */
export function renderPeekScopeCanvas(item, canvas, scopeWrap, isOpen) {
  if (isOpen ? !isOpen() : (!peekOverlay || peekOverlay.hidden)) return; // viewer closed before render
  var cw = scopeWrap.clientWidth;
  var ch = scopeWrap.clientHeight;
  if (cw < 10 || ch < 10) {
    // Layout not settled yet — retry.
    setTimeout(function () { renderPeekScopeCanvas(item, canvas, scopeWrap, isOpen); }, 40);
    return;
  }
  var dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Idle bed background (matches renderScopeView).
  var bed = ctx.createRadialGradient(cw / 2, ch / 2, 10, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
  var tone = scopeTone();
  bed.addColorStop(0, tone.bedA);
  bed.addColorStop(1, tone.bedB);
  ctx.fillStyle = bed;
  ctx.fillRect(0, 0, cw, ch);

  var src = scopeSource(item);
  if (!src) {
    // Image still loading — draw a shimmer ring and poll.
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, Math.min(cw, ch) * 0.3, 0, Math.PI * 2);
    ctx.strokeStyle = tone.busy;
    ctx.lineWidth = 4;
    ctx.stroke();
    setTimeout(function () { renderPeekScopeCanvas(item, canvas, scopeWrap, isOpen); }, 150);
    return;
  }

  var sw = src.width, sh = src.height;
  var cover = Math.max(cw / sw, ch / sh);
  var vw = cw / cover, vh = ch / cover;
  var sx = (sw - vw) / 2, sy = (sh - vh) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(src, sx, sy, vw, vh, 0, 0, cw, ch);

  // Soft vignette — matches renderScopeView.
  var vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.42, cw / 2, ch / 2, Math.max(cw, ch) * 0.72);
  vg.addColorStop(0, 'rgba(20, 22, 36, 0)');
  vg.addColorStop(1, 'rgba(20, 22, 36, 0.35)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, cw, ch);
}

/** Close the peek overlay and restore focus to the source piece. */
export function closePinnedPeek() {
  if (!peekOverlay) return;
  peekOverlay.hidden = true;
  var returnId = peekOverlay.dataset.returnFocusId;
  if (returnId && state.pieceEls && state.pieceEls[returnId]) {
    state.pieceEls[returnId].focus({ preventScroll: true });
  }
}

/** Spoken description of what a machine reveals for an item (aria only —
    the displays themselves stay text-free). */
export function revealText(item) {
  var parts = [item.label];
  var info = item.info || {};
  if (info.title && info.title !== item.label) parts.push(info.title);
  if (info.text) parts.push(info.text);
  if (item.analyzer && item.analyzer.lines && item.analyzer.lines.length) {
    parts.push(item.analyzer.lines.join(', '));
  }
  return parts.join('. ');
}

/* ── Lock In ──────────────────────────────────────────────────────── */

export function onTraysClick(ev) {
  var lockBtn = ev.target.closest ? ev.target.closest('[data-lock]') : null;
  if (!lockBtn || !state.game) return;
  var b = Number(lockBtn.dataset.lock);
  var game = state.game;
  var result = game.submitBox(b);
  if (result.kind === 'incomplete') return;

  if (result.kind === 'correct') {
    playSound('correct');
    announce('Correct! "' + result.group.name + '" locked in.');
  } else {
    playSound('wrong');
    playSound('wrong-crack');
    var gbox = document.getElementById('guesses-box');
    if (gbox) {
      gbox.classList.remove('wrong-feedback');
      void gbox.offsetWidth;
      gbox.classList.add('wrong-feedback');
      var lastPip = gbox.querySelectorAll('.pip.used');
      lastPip = lastPip[lastPip.length - 1];
      if (lastPip) lastPip.classList.add('just-broke');
      setTimeout(function () {
        gbox.classList.remove('wrong-feedback');
        if (lastPip) lastPip.classList.remove('just-broke');
      }, 700);
    }
    slotEls[b].forEach(function (slotEl) {
      slotEl.classList.remove('wrong-shake');
      void slotEl.offsetWidth;
      slotEl.classList.add('wrong-shake');
    });
    var trayWrongEl = trayEls[b];
    trayWrongEl.classList.remove('is-wrong');
    void trayWrongEl.offsetWidth;
    trayWrongEl.classList.add('is-wrong');
    setTimeout(function () { trayWrongEl.classList.remove('is-wrong'); }, 400);
    var boxIds = game.staging[b].filter(function (c) { return c !== null; });
    boxIds.forEach(function (itemId) {
      var pieceEl = state.pieceEls[itemId];
      if (!pieceEl) return;
      pieceEl.classList.remove('is-shake');
      void pieceEl.offsetWidth;
      pieceEl.classList.add('is-shake');
      setTimeout(function () { pieceEl.classList.remove('is-shake'); }, 400);
    });
    var msg = state.settings.casual
      ? 'Not quite. Wrong guess ' + game.mistakes + '.'
      : 'Not quite. ' + Math.max(game.mistakesLeft, 0) + ' guess' + (game.mistakesLeft === 1 ? '' : 'es') + ' left.';
    if (result.oneAway) {
      msg += ' One away!';
      playSound('one-away');
      toast('One away!');
      var trayOneAwayEl = trayEls[b];
      trayOneAwayEl.classList.remove('is-one-away');
      void trayOneAwayEl.offsetWidth;
      trayOneAwayEl.classList.add('is-one-away');
      setTimeout(function () { trayOneAwayEl.classList.remove('is-one-away'); }, 1200);
    }
    announce(msg);
  }
}

/* ── Scatter ──────────────────────────────────────────────────────── */

export function onShuffle() {
  var game = state.game;
  if (!game || game.phase !== 'playing') return;
  var onDesk = game.puzzle.items.filter(function (item) { return pieceLocation(item.id).kind === 'desk'; });
  var spots = scatterSpots(onDesk.length, Math.random);
  onDesk.forEach(function (item, i) {
    state.desk.pos[item.id] = spots[i];
    state.desk.rot[item.id] = item.zone === 'tubes' ? 0 : -15 + 30 * Math.random();
  });
  playSound('shuffle');
  syncPieces();
  persistGame();
  announce('Desk pieces shuffled.');
}

/* ── Restricted-HTML sanitizer ───────────────────────────────────── */

export function sanitizeRichHtml(html) {
  if (!html) return '';
  var tpl = document.createElement('template');
  tpl.innerHTML = String(html);
  var out = document.createElement('div');
  sanitizeChildrenInto(tpl.content, out);
  return out.innerHTML;
}

/** Walk srcNode's children into outParent: allowlisted tags are rebuilt
    fresh (never copied — so no attribute, however apparently harmless,
    ever survives), everything else is unwrapped to its own children. */
export function sanitizeChildrenInto(srcNode, outParent) {
  srcNode.childNodes.forEach(function (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      outParent.appendChild(document.createTextNode(node.nodeValue));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return; // comments etc. — drop
    if (RICH_TAGS[node.tagName]) {
      var clean = document.createElement(node.tagName);
      sanitizeChildrenInto(node, clean);
      outParent.appendChild(clean);
    } else {
      sanitizeChildrenInto(node, outParent); // unwrap: keep text, drop tag
    }
  });
}

/* ── Results overlay ──────────────────────────────────────────────── */

/** editCtx: optional { groupId, blockIndex } — when present, adds
    contenteditable + data attributes for inline preview-mode editing. */
export function renderArticleBlock(block, editCtx) {
  if (!block) return null;
  if (block.type === 'heading') {
    var h = document.createElement('h4');
    h.className = 'result-article-heading';
    h.innerHTML = sanitizeRichHtml(block.text || '');
    if (editCtx) {
      h.contentEditable = 'true';
      h.className += ' results-editable';
      h.dataset.editGroup = editCtx.groupId;
      h.dataset.editField = 'article:' + editCtx.blockIndex + ':text';
      h.dataset.editRich = '1';
      h.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); h.blur(); } });
    }
    return h;
  }
  if (block.type === 'text') {
    var p = document.createElement('p');
    p.className = 'result-article-text';
    p.innerHTML = sanitizeRichHtml(block.text || '');
    if (editCtx) {
      p.contentEditable = 'true';
      p.className += ' results-editable';
      p.dataset.editGroup = editCtx.groupId;
      p.dataset.editField = 'article:' + editCtx.blockIndex + ':text';
      p.dataset.editRich = '1';
    }
    return p;
  }
  if (block.type === 'image' && block.src) {
    var fig = document.createElement('figure');
    fig.className = 'result-article-figure';
    var img = document.createElement('img');
    img.src = block.src;
    img.alt = block.caption || '';
    fig.appendChild(img);
    if (block.caption || editCtx) {
      var cap = document.createElement('figcaption');
      cap.className = 'result-article-caption';
      cap.textContent = block.caption || '';
      if (editCtx) {
        cap.contentEditable = 'true';
        cap.className += ' results-editable';
        cap.dataset.editGroup = editCtx.groupId;
        cap.dataset.editField = 'article:' + editCtx.blockIndex + ':caption';
        cap.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); cap.blur(); } });
      }
      fig.appendChild(cap);
    }
    return fig;
  }
  return null;
}

/** One tier-colored placard: name, tier, items, lede (`explanation`), and
    — if the group has one — its full article body underneath. Groups
    without an article render exactly as before (placard + explanation).
    When state.previewMode is true, text nodes are contenteditable so the
    author can edit them inline; changes post dp2d-results-edit to parent. */
var RESULT_TIER_NAMES = { 1: 'Easiest', 2: 'Medium', 3: 'Hard', 4: 'Trickiest' };
var RESULT_ZONE_NAMES = { photo: 'photo', tubes: 'X-ray film', rack: 'slide', rx: 'prescription', corkboard: 'note', folder: 'chart' };

/** Draws a clue as the desk object it was: polaroid, lit film, scope
    view, prescription slip, or sticky note. */
/* The results screen shows each clue as the very piece from the desk (same
   texture, writing and image), scaled to fill its spot. A slide also shows its
   microscope view under it; a film is shown lit, as on the light box. The
   tilt comes from the clue id, so it is the same every time. */
function buildResultPiece(item, puzzle) {
  var box = document.createElement('div');
  box.className = 'result-piece result-piece-' + item.zone;
  box.setAttribute('aria-hidden', 'true');
  box._item = item;
  var letter = '';
  if (item.zone === 'rack' && puzzle) {
    var n = puzzle.items.filter(function (it) { return it.zone === 'rack'; }).map(function (it) { return it.id; }).indexOf(item.id);
    letter = n >= 0 ? String.fromCharCode(65 + n) : '';
  }
  var p = buildPieceEl(item, { still: true, letter: letter });
  var rng = mulberry32(hashString(item.id + ':results'));
  p.style.setProperty('--rot', (item.zone === 'tubes' || item.zone === 'rack' ? 0 : -3 + 6 * rng()).toFixed(2) + 'deg');
  texturePiece(item, p);
  box.appendChild(p);
  var scopeImg = item.scope && item.scope.image;
  if (item.zone === 'rack' && scopeImg) {
    var view = document.createElement('span');
    view.className = 'result-scope-view';
    view.style.backgroundImage = 'url("' + scopeImg + '")';
    box.appendChild(view);
  }
  return box;
}

/** Size the results pieces under root to their spots and fit their writing.
    Needs layout, so it runs whenever notes open (and the Studio preview draws). */
export function fitResultPieces(root) {
  Array.prototype.forEach.call((root || document).querySelectorAll('.result-piece'), function (box) {
    var p = box.querySelector('.piece');
    if (!p || !box.offsetWidth) return;
    p.style.setProperty('--responsive-scale', '1');
    // Fit the writing first (as on the desk), so a long clue doesn't make its note bigger.
    var item = box._item || { id: p.dataset.itemId, zone: '' };
    var cfg = LABEL_FIT_ZONES[item.zone];
    var t = cfg && p.querySelector(cfg.sel);
    if (t && t.textContent) fitOneLabel(t, cfg.maxLines, item);
    // Drawn size at scale 1 (includes the piece type's own size factor and its tilt).
    var r0 = p.getBoundingClientRect(), w = r0.width, h = r0.height;
    if (!w || !h) return;
    var view = box.querySelector('.result-scope-view');
    var maxW = box.clientWidth - 12, maxH = view ? 90 : box.clientHeight - 16;
    var k = Math.min(maxW / w, maxH / h, 3);
    p.style.setProperty('--responsive-scale', k.toFixed(3));
    if (view) {
      p.style.top = (h * k / 2 + 8) + 'px';
      view.style.top = (h * k + 18) + 'px';
    }
  });
}
/** A clue's own results-screen note (item.note, plain text), or ''. */
export function itemResultNote(item) {
  return item && typeof item.note === 'string' ? item.note.trim() : '';
}

/** Pairs each clue with its teaching line. A clue's own note (item.note)
    wins; otherwise the line comes from the group's article, text block i
    for clue i ("<b>Head</b>: body"), which is how puzzles without notes
    have always rendered. `note` rows are plain text, not HTML. */
function resultTeachingRows(puzzle, g) {
  var texts = (g.article || []).filter(function (a) { return a && a.type === 'text'; }).map(function (a) { return a.text || ''; });
  return g.itemIds.map(function (id, i) {
    var item = puzzle.items.find(function (it) { return it.id === id; }) || { id: id, label: id, info: {} };
    var raw = texts[i] || '';
    var m = raw.match(/^<b>([\s\S]*?)<\/b>:\s*([\s\S]*)$/);
    var row = { item: item, puzzle: puzzle, head: m ? m[1] : ((item.info && item.info.title) || item.label), body: m ? m[2] : raw };
    var note = itemResultNote(item);
    if (note) row.note = note;
    return row;
  });
}

/** One clue row of a placard's teaching notes: thumb, head, then the note
    or article line. */
function buildTeachRow(row, i) {
  var r = document.createElement('div');
  r.className = 'result-teach-row';
  r.appendChild(buildResultPiece(row.item, row.puzzle));
  var copy = document.createElement('div');
  var h4 = document.createElement('h4');
  h4.innerHTML = sanitizeRichHtml(row.head);
  var kind = document.createElement('small');
  kind.textContent = RESULT_ZONE_NAMES[row.item.zone] || '';
  h4.appendChild(kind);
  var p = document.createElement('p');
  if (row.note) {
    p.className = 'result-clue-note';
    p.textContent = row.note;
  } else {
    p.innerHTML = sanitizeRichHtml(row.body);
  }
  copy.appendChild(h4);
  copy.appendChild(p);
  r.appendChild(copy);
  return r;
}

/** "John D. · MS2" from a group's optional submitter credit, or '' when
    the group has none (or only a blank name). */
function creditText(c) {
  if (!c || typeof c.name !== 'string' || !c.name.trim()) return '';
  var line = typeof c.line === 'string' ? c.line.trim() : '';
  return c.name.trim() + (line ? ' · ' + line : '');
}
function groupCreditText(g) { return creditText(g && g.credit); }
/** "John D. · MS2" from the puzzle-level credit (a full puzzle sent in by one
    person), or '' when there is none. Shown once on the results screen. */
export function puzzleCreditText(puzzle) { return creditText(puzzle && puzzle.credit); }
/** A group's own "Category by" line, unless it just repeats the puzzle's author. */
function placardCreditText(puzzle, g) {
  var line = groupCreditText(g);
  if (!line) return '';
  var pc = puzzle && puzzle.credit;
  if (puzzleCreditText(puzzle) && pc.name.trim().toLowerCase() === g.credit.name.trim().toLowerCase()) return '';
  return line;
}

/** A group sent in by a classmate who chose "Stay anonymous": the published
    JSON carries `credit: {anonymous: true}` with no name. No credit key at
    all means a house-written group, which shows nothing. */
export function isAnonymousCredit(c) {
  return !!(c && typeof c === 'object' && c.anonymous === true && !creditText(c));
}

/* ── Contributor credit label (approved option C1, tilt + glare) ──
   Cream paper "Submitted by" label on the frosted end of a glass slide with a
   faint H&E smear. It flips in once when scrolled into view, tilts toward the
   pointer on hover (rAF-throttled, transform/opacity only) and springs back on
   leave; a tap gives a short wiggle and flare. Reduced motion: no entrance,
   no tilt, just a still sheen on hover. */
var SIG_PATH = 'M2 5 C 14 1, 22 7, 34 4 S 58 1, 70 4 S 84 6, 90 2';
function clSpan(cls, txt) {
  var n = document.createElement('span');
  if (cls) n.className = cls;
  if (txt != null) n.textContent = txt;
  return n;
}
/** blank = the dashed "your name here" CTA version. */
export function buildCreditLabel(line, blank) {
  var wrap = clSpan('credit-label' + (blank ? ' is-blank' : ''));
  var slide = clSpan('cl-slide');
  if (blank) wrap.setAttribute('aria-hidden', 'true');
  else slide.setAttribute('aria-label', 'Category submitted by ' + line);
  var tissue = clSpan('cl-tissue');
  tissue.setAttribute('aria-hidden', 'true');
  var paper = clSpan('cl-paper');
  paper.appendChild(clSpan('cl-cap', 'Submitted by'));
  if (blank) {
    paper.appendChild(clSpan('cl-blank', 'your name here'));
  } else {
    var sig = paper.appendChild(clSpan('cl-sig', line));
    sig.setAttribute('aria-hidden', 'true');
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 92 7');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', SIG_PATH);
    svg.appendChild(path);
    paper.appendChild(svg);
  }
  var glass = clSpan('cl-glass', blank ? '+' : null);
  glass.setAttribute('aria-hidden', 'true');
  var glare = clSpan('cl-glare');
  glare.setAttribute('aria-hidden', 'true');
  slide.appendChild(tissue);
  slide.appendChild(paper);
  slide.appendChild(glass);
  slide.appendChild(glare);
  wrap.appendChild(slide);
  return wrap;
}

function clReduced() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
var clQueued = null, clRaf = 0;
function clFlush() {
  clRaf = 0;
  var q = clQueued;
  clQueued = null;
  if (!q) return;
  var r = q.slide.getBoundingClientRect();
  if (!r.width || !r.height) return;
  var px = Math.max(-1, Math.min(1, ((q.x - r.left) / r.width) * 2 - 1));
  var py = Math.max(-1, Math.min(1, ((q.y - r.top) / r.height) * 2 - 1));
  q.slide.style.setProperty('--px', px.toFixed(3));
  q.slide.style.setProperty('--py', py.toFixed(3));
}
/* Credit-label clink: quiet, through the game's master volume and Sound setting. */
var clClinkAt = 0;
function clClink() {
  var ctx = uiAudioCtx();
  var now = performance.now();
  if (!ctx || now - clClinkAt < 250) return; // no machine-gun clinks on a jittery edge
  clClinkAt = now;
  try { glassClink(ctx, audio.master, 0.16); } catch (e) { /* audio blocked */ }
}
function clRestart(node, cls, ms) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  clearTimeout(node._clT);
  node._clT = setTimeout(function () { node.classList.remove(cls); }, ms);
}
var clObserver = null;
/** Wires every unwired signed label under root: play-once entrance + pointer. */
export function wireCreditLabels(root) {
  var labels = root.querySelectorAll('.credit-label:not(.is-blank):not([data-wired])');
  var reduced = clReduced();
  if (!reduced && !clObserver && 'IntersectionObserver' in window) {
    clObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('is-in');
        clObserver.unobserve(e.target);
      });
    }, { threshold: 0.6 });
  }
  Array.prototype.forEach.call(labels, function (wrap) {
    wrap.setAttribute('data-wired', '');
    if (reduced || !clObserver) wrap.classList.add('is-in', 'no-entrance');
    else { wrap.classList.add('is-waiting'); clObserver.observe(wrap); }
    var slide = wrap.querySelector('.cl-slide');
    slide.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'touch') return;
      slide.classList.add('is-hover');
      clClink();
      if (!clReduced()) slide.classList.add('is-live');
    });
    slide.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' || clReduced()) return;
      clQueued = { slide: slide, x: e.clientX, y: e.clientY };
      if (!clRaf) clRaf = requestAnimationFrame(clFlush);
    });
    slide.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'touch') return;
      if (clQueued && clQueued.slide === slide) clQueued = null;
      slide.classList.remove('is-hover', 'is-live');
      slide.style.setProperty('--px', '0');
      slide.style.setProperty('--py', '0');
    });
    slide.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch' || clReduced()) return;
      clRestart(slide, 'is-tap', 800);
    });
  });
}

export function buildResultPlacard(puzzle, g, solvedGroupIds, index) {
  var isPreview = !!state.previewMode;
  var card = document.createElement('div');
  card.className = 'result-placard' + (solvedGroupIds.has(g.id) ? ' solved-by-player' : '');
  card.style.setProperty('--group-color', 'var(--tier-' + g.tier + ')');
  card.style.setProperty('--group-ink', 'var(--tier-' + g.tier + '-ink)');
  card.style.animationDelay = (0.12 + (index || 0) * 0.07) + 's';
  card.setAttribute('aria-expanded', isPreview ? 'true' : 'false');

  if (isPreview) {
    var hint = document.createElement('p');
    hint.className = 'results-preview-hint';
    hint.textContent = 'Preview mode: click any text to edit it — changes save to the draft.';
    card.appendChild(hint);
  }

  // Head row: tier band | name + explanation | four clue objects
  var head = document.createElement(isPreview ? 'div' : 'button');
  head.className = 'result-placard-head';
  if (!isPreview) head.type = 'button';

  var band = document.createElement('span');
  band.className = 'result-placard-band';
  var tier = document.createElement('span');
  tier.className = 'result-placard-name';
  tier.textContent = RESULT_TIER_NAMES[g.tier] || ('Tier ' + g.tier);
  var by = document.createElement('span');
  by.className = 'result-placard-by';
  by.textContent = solvedGroupIds.has(g.id) ? '✓ found' : 'revealed';
  band.appendChild(tier);
  band.appendChild(by);

  var text = document.createElement('span');
  text.className = 'result-placard-text';
  var h3 = document.createElement('h3');
  h3.textContent = g.name;
  if (isPreview) {
    h3.contentEditable = 'true';
    h3.className = 'results-editable';
    h3.dataset.editGroup = g.id;
    h3.dataset.editField = 'name';
    h3.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); h3.blur(); } });
  }
  var explEl = document.createElement('p');
  explEl.className = 'result-placard-explanation';
  explEl.textContent = g.explanation;
  if (isPreview) {
    explEl.contentEditable = 'true';
    explEl.className += ' results-editable';
    explEl.dataset.editGroup = g.id;
    explEl.dataset.editField = 'explanation';
    explEl.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); explEl.blur(); } });
  }
  text.appendChild(h3);
  text.appendChild(explEl);
  // Who submitted this category sits at the right end of the header row: a
  // signed slide label for a named classmate, a quiet line for an anonymous
  // one, nothing for house-written groups.
  var creditBox = null;
  var creditLine = placardCreditText(puzzle, g);
  if (creditLine || isAnonymousCredit(g && g.credit)) {
    creditBox = document.createElement('span');
    creditBox.className = 'result-placard-side';
    if (creditLine) {
      creditBox.appendChild(buildCreditLabel(creditLine));
    } else {
      var anonEl = document.createElement('span');
      anonEl.className = 'result-placard-credit is-anon';
      anonEl.textContent = 'Category by an anonymous classmate';
      creditBox.appendChild(anonEl);
    }
  }
  if (!isPreview) {
    var more = document.createElement('span');
    more.className = 'result-placard-more';
    text.appendChild(more);
  }

  // The clue pictures live only in the opened notes (bigger there).
  head.appendChild(band);
  head.appendChild(text);
  if (creditBox) head.appendChild(creditBox);
  card.appendChild(head);

  // Body: teaching rows (play) or the editable article (editor preview).
  if (isPreview) {
    // Clue notes are edited in the editor, so they show here read-only.
    var noted = resultTeachingRows(puzzle, g).filter(function (row) { return row.note; });
    if (noted.length) {
      var notes = document.createElement('div');
      notes.className = 'result-teach result-clue-notes';
      noted.forEach(function (row, i) { notes.appendChild(buildTeachRow(row, i)); });
      card.appendChild(notes);
    }
    if (Array.isArray(g.article) && g.article.length) {
      var article = document.createElement('div');
      article.className = 'result-article';
      g.article.forEach(function (block, bi) {
        var node = renderArticleBlock(block, { groupId: g.id, blockIndex: bi });
        if (node) article.appendChild(node);
      });
      card.appendChild(article);
    }
  } else {
    var teach = document.createElement('div');
    teach.className = 'result-teach layout-grid'; // the four clues side by side, big
    resultTeachingRows(puzzle, g).forEach(function (row, i) {
      teach.appendChild(buildTeachRow(row, i));
    });
    var n = (g.anki && g.anki.nids || []).length;
    if (n) {
      var chip = document.createElement('p');
      chip.className = 'result-anki-chip';
      chip.textContent = n + ' Anki cards';
      teach.appendChild(chip);
    }
    card.appendChild(teach);
    head.addEventListener('click', function () {
      var open = card.getAttribute('aria-expanded') === 'true';
      card.setAttribute('aria-expanded', open ? 'false' : 'true');
      if (!open) requestAnimationFrame(function () { fitResultPieces(card); });
    });
  }
  return card;
}

/** Renders the results overlay for any puzzle + solved-group set. Both the
    real end-of-game path (showResults) and the editor's "Preview results"
    button use this. */
export function showResultsForPuzzle(puzzle, opts) {
  opts = opts || {};
  var won = opts.won !== false;
  if (els.resultsEyebrow) {
    var dateText = '';
    if (puzzle.date) {
      var d = new Date(puzzle.date + 'T12:00:00');
      if (!isNaN(d)) dateText = ' · ' + d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    }
    els.resultsEyebrow.textContent = 'Case file' + dateText;
  }
  els.resultsTitle.textContent = puzzle.title || opts.title || 'Solved!';
  els.resultsSub.textContent = opts.sub || '';
  // Puzzle-level credit: one byline under the title (a full puzzle has one author).
  if (els.resultsCredit) {
    var byline = puzzleCreditText(puzzle);
    els.resultsCredit.textContent = byline ? 'Puzzle by ' + byline : '';
    els.resultsCredit.hidden = !byline;
  }
  if (els.resultsStamp) {
    els.resultsStamp.textContent = won ? 'Case closed' : 'Unsolved';
    els.resultsStamp.classList.remove('is-stamped');
    void els.resultsStamp.offsetWidth; // restart the stamp animation
    els.resultsStamp.classList.add('is-stamped');
  }

  var solvedGroupIds = opts.solvedGroupIds || new Set();
  if (els.resultsFound) els.resultsFound.textContent = solvedGroupIds.size + ' / ' + puzzle.groups.length;

  var hintsObj = opts.hints || {};
  var hintDefs = [['labels', 'Label Images'], ['seeds', 'Seed the Trays'], ['category', 'Reveal a Category']];
  // Hints tile: "Hints used / 1 of 3 / Label Images" — the count, out of how many
  // the game offers, then which ones (or a short "none" note).
  var usedNames = hintDefs.filter(function (h) { return hintsObj[h[0]]; }).map(function (h) { return h[1]; });
  var usedCount = usedNames.length;
  if (!usedCount && opts.legacyHintsUsed) usedCount = Math.min(opts.legacyHintsUsed, hintDefs.length);
  if (els.resultsHintsK) els.resultsHintsK.textContent = 'Hints used';
  if (els.resultsHints) els.resultsHints.textContent = usedCount + ' of ' + hintDefs.length;
  if (els.resultsHintsSub) {
    els.resultsHintsSub.textContent = usedNames.length ? usedNames.join(', ') : (usedCount ? '' : (won ? 'Solved without help' : 'None used'));
  }

  // Solve path: one row of tier colors per guess.
  var attempts = opts.attempts || [];
  if (els.resultsPath) {
    els.resultsPath.innerHTML = '';
    attempts.forEach(function (attempt, r) {
      var tiers = attempt.itemIds.map(function (id) {
        var grp = groupOfItem(puzzle, id);
        return grp ? grp.tier : 0;
      });
      var row = document.createElement('div');
      row.className = 'results-path-row';
      row.style.animationDelay = (0.25 + r * 0.07) + 's';
      var counts = {};
      tiers.forEach(function (t) {
        counts[t] = (counts[t] || 0) + 1;
        var sq = document.createElement('span');
        sq.className = 'results-sq';
        sq.style.background = t ? 'var(--tier-' + t + ')' : 'var(--panel-edge)';
        row.appendChild(sq);
      });
      var best = Math.max.apply(null, Object.keys(counts).map(function (k) { return counts[k]; }));
      var note = document.createElement('span');
      note.className = 'results-path-note' + (best === 4 ? '' : ' is-bad');
      note.textContent = best === 4 ? 'found ' + (RESULT_TIER_NAMES[tiers[0]] || '').toLowerCase() : (best === 3 ? 'one away' : 'miss');
      row.appendChild(note);
      els.resultsPath.appendChild(row);
    });
  }
  if (els.resultsPathBlock) els.resultsPathBlock.hidden = !attempts.length;
  if (els.resultsMe) els.resultsMe.classList.toggle('no-path', !attempts.length);

  els.resultsGroups.innerHTML = '';
  var ordered = puzzle.groups.slice().sort(function (a, b) { return a.tier - b.tier; });
  ordered.forEach(function (g, i) {
    els.resultsGroups.appendChild(buildResultPlacard(puzzle, g, solvedGroupIds, i));
  });
  wireCreditLabels(els.resultsGroups);
  // "Submitted by YOU" slide in the bottom row: real games only, not the editor preview.
  var submit = document.getElementById('btn-results-submit');
  if (submit) {
    submit.hidden = !!state.previewMode;
    wireCreditLabels(submit.parentNode);
  }

  hideResultsClass(); // showResults fills it in for real games only
  els.shareFallback.hidden = true;
  if (els.btnCopyAnki) {
    var ankiResult = buildAnkiSearch(puzzle);
    els.btnCopyAnki.hidden = ankiResult.noteCount === 0;
  }
  openResultsOverlay();
  var card = els.overlayResults.querySelector('.results-card');
  if (card) card.scrollTop = 0;
}

export function showResults() {
  var game = state.game;
  var won = game.phase === 'won';
  var solvedGroupIds = new Set(game.solved.map(function (s) { return s.groupId; }));
  var casualSuffix = game.casual ? ' Casual mode.' : '';
  var guesses = game.mistakes + 1; // a clean solve is 1 guess, one wrong guess makes it 2
  showResultsForPuzzle(game.puzzle, {
    won: won,
    sub: won
      ? 'Solved in ' + guesses + ' guess' + (guesses === 1 ? '' : 'es') + '.' + casualSuffix
      : 'Out of guesses. Here is how the groups fit together.' + casualSuffix,
    hints: state.desk.hints || {},
    legacyHintsUsed: state.desk.hintsUsed,
    solvedGroupIds: solvedGroupIds,
    attempts: game.attempts,
  });  renderResultsClass(game.puzzle);
}

/** ?preview boot, in response to the editor's "Preview results" button:
    load the current draft and show its results overlay as if every group
    had just been solved — the exact game-end view, without playing. */
export function showPreviewResultsFromDraft() {
  if (!state.game) return;
  var puzzle = state.game.puzzle;
  showResultsForPuzzle(puzzle, {
    title: 'Solved!',
    sub: 'Editor preview.',
    solvedGroupIds: new Set(puzzle.groups.map(function (g) { return g.id; })),
  });
}

/** Post a results-edit message to the parent editor.
    final=true signals the editor to push the preview refresh. */
function postResultsEdit(el, final) {
  var groupId = el.dataset.editGroup;
  var field = el.dataset.editField;
  if (!groupId || !field) return;
  var isRich = el.dataset.editRich === '1';
  var value = isRich ? sanitizeRichHtml(el.innerHTML) : el.textContent;
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'dp2d-results-edit', groupId: groupId, field: field, value: value, final: !!final }, '*');
  }
}

/** Set up delegated input/blur listeners on the results overlay for
    inline preview-mode editing. Call once after preview mode is enabled. */
export function bindResultsEdit() {
  if (!els.overlayResults) return;
  els.overlayResults.addEventListener('input', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-edit-group][data-edit-field]') : null;
    if (!el) return;
    clearTimeout(resultsEditTimer);
    resultsEditTimer = setTimeout(function () { postResultsEdit(el, false); }, 250);
  });
  els.overlayResults.addEventListener('blur', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-edit-group][data-edit-field]') : null;
    if (!el) return;
    clearTimeout(resultsEditTimer);
    postResultsEdit(el, true); // final=true → editor will pushPreview
  }, true); // capture so blur (which doesn't bubble) is caught
}

/* ── Share + Anki ──────────────────────────────────────────────────── */

// Stats T6 (docs/08-stats-plan.md): "Fewer mistakes than X% of players" when
// the class totals are loaded and at least 10 standard finishes exist.
export function buildShareText() {
  var game = state.game;
  var puzzle = game.puzzle;
  // Just the grid, the result, and the link (Thirth, 2026-11-02).
  var lines = [];
  game.attempts.forEach(function (attempt) {
    var row = attempt.itemIds.map(function (id) {
      var group = groupOfItem(puzzle, id);
      return TIER_EMOJI[group.tier] || '⬜';
    }).join('');
    lines.push(row);
  });
  var won = game.phase === 'won', g = game.mistakes + 1;
  lines.push((won ? 'Solved in ' + g + ' guess' + (g === 1 ? '' : 'es') : 'Not solved') + (state.settings.casual ? ' (casual)' : ''));
  lines.push('pathologyconnections.org');
  return lines.join('\n');
}

export function onShare() {
  var text = buildShareText();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      toast('Copied to clipboard!');
    }, function () { showShareFallback(text); });
  } else {
    showShareFallback(text);
  }
}

export function showShareFallback(text) {
  els.shareFallback.value = text;
  els.shareFallback.hidden = false;
  els.shareFallback.focus();
  els.shareFallback.select();
  toast('Select the text below to copy.');
}

export function buildAnkiSearch(puzzle) {
  var groups = (puzzle && Array.isArray(puzzle.groups)) ? puzzle.groups : [];
  var seen = Object.create(null);
  var nids = [];
  var groupCount = 0;
  groups.forEach(function (g) {
    if (!g || !g.anki || !Array.isArray(g.anki.nids)) return;
    groupCount++;
    g.anki.nids.forEach(function (id) {
      if (typeof id === 'number' && Number.isInteger(id) && id > 0 && !seen[id]) {
        seen[id] = true;
        nids.push(id);
      }
    });
  });
  if (nids.length === 0) return { text: '', noteCount: 0, groupCount: 0 };
  return { text: 'nid:' + nids.join(','), noteCount: nids.length, groupCount: groupCount };
}

export function onCopyAnki() {
  var puzzle = state.game && state.game.puzzle;
  var result = buildAnkiSearch(puzzle);
  var text = result.text;
  var noteCount = result.noteCount;
  var msg = 'Copied Anki search for ' + noteCount + ' notes - paste into Browse';
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      toast(msg);
    }, function () { showShareFallback(text); });
  } else {
    showShareFallback(text);
  }
}

// Repaint the scope screen when the theme flips (its idle colors come from tokens).
if (window.MutationObserver) {
  new MutationObserver(function () { renderScopeView(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
