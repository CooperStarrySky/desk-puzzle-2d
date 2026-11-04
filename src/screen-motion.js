/* Menu <-> desk transition.
 * Going in: the menu slides away (header up, headline left, archive down) and
 * the clicked puzzle card lifts and slides off to the right. The desk then assembles: top bar
 * drops in, microscope from the left, X-ray rail from the right, desk rises,
 * trays come up from the bottom, and the pieces settle one after another.
 * Going back runs the same idea in reverse.
 * Uses the individual `translate` / `scale` properties so it never fights the
 * `transform` that places every piece. Reduced motion: a short crossfade.
 * Imports: nothing. */

var OUT = 'cubic-bezier(.55,0,.9,.45)';   // exits: start slow, leave fast
var IN = 'cubic-bezier(.16,1,.3,1)';       // entrances: arrive fast, settle soft
var running = [];
var lastCard = null;

/* Remember which card was clicked so it can grow into the desk. */
export function noteMenuCard(el) { lastCard = el || null; }

function reduced() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function anim(el, frames, opts) {
  if (!el || !el.animate || el.hidden) return null;
  var a = el.animate(frames, Object.assign({ fill: 'both' }, opts));
  running.push(a);
  return a;
}

function finishAll() {
  running.forEach(function (a) { try { a.cancel(); } catch (e) { /* */ } });
  running = [];
}

/* Pin a screen in place (as it looks at the current scroll) so it can play its
   exit on top of the next screen without taking up layout. */
function pin(screen) {
  var y = window.scrollY || 0;
  screen.hidden = false;
  screen.classList.add('is-leaving');
  screen.style.top = (-y) + 'px';
  return function unpin() {
    screen.classList.remove('is-leaving');
    screen.style.top = '';
    screen.hidden = true;
  };
}

function q(root, sel) { return root.querySelector(sel); }

/* The clicked card lifts a little (same shape, no stretching), then slides
   off to the right with the rest of the menu. */
function liftCard(card) {
  if (!card) return;
  lastCard = card;
  anim(card, [
    { translate: '0 0', scale: '1', opacity: 1 },
    { translate: '0 -8px', scale: '1.03', opacity: 1, offset: 0.3 },
    { translate: '240px -8px', scale: '1.03', opacity: 0 }
  ], { duration: 560, easing: 'cubic-bezier(.45,0,.75,.3)' });
}

function slideIn(el, from, delay, dur) {
  anim(el, [{ translate: from, opacity: 0 }, { translate: '0 0', opacity: 1 }],
    { duration: dur || 620, delay: delay || 0, easing: IN });
}
function slideOut(el, to, delay, dur) {
  anim(el, [{ translate: '0 0', opacity: 1 }, { translate: to, opacity: 0 }],
    { duration: dur || 380, delay: delay || 0, easing: OUT });
}

function dealPieces(play, start) {
  var pieces = Array.prototype.slice.call(play.querySelectorAll('.piece-layer .piece'));
  pieces.forEach(function (p, i) {
    anim(p, [
      { opacity: 0, scale: '1.12', translate: '0 -14px' },
      { opacity: 1, scale: '1', translate: '0 0' }
    ], { duration: 460, delay: start + i * 28, easing: IN });
  });
}

var seq = 0;

/* The header's contents (not the header itself, which carries the line). */
function headParts(head) {
  if (!head) return [];
  var row = head.querySelector('.site-head-row') || head;
  return Array.prototype.slice.call(row.children);
}
function lineY(head) { return head ? head.getBoundingClientRect().bottom : -1; }

/* Run after the new screen's own layout pass (the game measures the desk on
   the next two frames), so nothing is measured while it is mid-slide. */
function afterLayout(fn) {
  requestAnimationFrame(function () { requestAnimationFrame(function () { requestAnimationFrame(fn); }); });
}

/**
 * Swap screens with motion. `show` makes the destination visible (and
 * hides the source) exactly as before; this only adds the animation.
 * dir: 'toPlay' or 'toMenu'.
 * The header line never disappears: it glides from the old header's height
 * to the new one while the buttons inside cross-fade.
 */
export function transition(dir, menu, play, show) {
  finishAll();
  var token = ++seq;
  // A swap cut short by this one leaves its old screen pinned: release it.
  Array.prototype.forEach.call(document.querySelectorAll('.screen.is-leaving'), function (el) { el.classList.remove('is-leaving'); el.style.top = ''; });
  Array.prototype.forEach.call(document.querySelectorAll('.site-head, .play-header'), function (el) { el.style.borderBottomColor = ''; });
  var toPlay = dir === 'toPlay';
  var from = toPlay ? menu : play, to = toPlay ? play : menu;
  var animate = from && to && !from.hidden && document.body.animate;
  if (!animate) { show(); return; }

  var fromHead = q(from, toPlay ? '.site-head' : '.play-header');
  var toHead = q(to, toPlay ? '.play-header' : '.site-head');
  var fromLine = lineY(fromHead);
  var unpin = pin(from);
  show();
  from.hidden = false; // keep the old screen up while it leaves
  window.scrollTo(0, 0);
  to.style.visibility = 'hidden'; // laid out, but unseen until it has been measured
  var calm = reduced();

  // The old screen leaves right away.
  if (calm) {
    anim(from, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
  } else {
    headParts(fromHead).forEach(function (el) { slideOut(el, '0 -10px', 0, 260); });
    if (toPlay) {
      slideOut(q(menu, '.hero-copy'), '-160px 0', 0, 420);
      slideOut(q(menu, '.menu-all'), '0 120px', 30, 420);
      slideOut(q(menu, '.home-invite'), '0 160px', 60, 420);
      var card = lastCard && menu.contains(lastCard) ? lastCard : q(menu, '#btn-play-featured');
      var cards = menu.querySelectorAll('.pcard, .puzzle-card');
      Array.prototype.forEach.call(cards, function (c) { if (c !== card && !c.contains(card)) slideOut(c, '0 60px', 0, 340); });
      liftCard(card);
    } else {
      slideOut(q(play, '#scope-panel'), '-120% 0', 0, 400);
      slideOut(q(play, '.wall-area'), '140px 0', 0, 400);
      slideOut(q(play, '#piece-layer'), '0 90px', 0, 380);
      slideOut(q(play, '.desk-surface'), '0 60px', 40, 400);
      slideOut(q(play, '#tray-hud'), '0 110%', 40, 400);
    }
  }

  afterLayout(function () {
    to.style.visibility = '';
    if (token !== seq) return;
    if (calm) {
      anim(to, [{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    } else {
      // One line: hide the old one and slide the new header up or down from where the old line was.
      if (fromHead) fromHead.style.borderBottomColor = 'transparent';
      var dy = fromLine - lineY(toHead);
      if (toHead && fromLine > 0 && Math.abs(dy) > 0.5) {
        anim(toHead, [{ translate: '0 ' + dy + 'px' }, { translate: '0 0' }], { duration: 520, easing: IN });
      }
      headParts(toHead).forEach(function (el, i) { slideIn(el, '0 10px', 120 + i * 40, 420); });
      if (toPlay) {
        slideIn(q(play, '#scope-panel'), '-120% 0', 120, 700);
        slideIn(q(play, '.wall-area'), '140px 0', 160, 700);
        slideIn(q(play, '.desk-surface'), '0 60px', 200, 700);
        slideIn(q(play, '#tray-hud'), '0 110%', 260, 720);
        dealPieces(play, 400);
      } else {
        slideIn(q(menu, '.hero-copy'), '-160px 0', 60, 640);
        slideIn(q(menu, '#btn-play-featured'), '0 40px', 100, 640);
        slideIn(q(menu, '.menu-all'), '0 120px', 140, 680);
        slideIn(q(menu, '.home-invite'), '0 160px', 180, 680);
      }
    }

    // Tidy up when every animation has ended (or was cut short by the next swap).
    var mine = running.slice(), cleaned = false;
    var cleanup = function () {
      if (cleaned) return; cleaned = true;
      mine.forEach(function (a) { try { a.cancel(); } catch (e) { /* */ } });
      running = running.filter(function (a) { return mine.indexOf(a) === -1; });
      if (fromHead) fromHead.style.borderBottomColor = '';
      unpin(); lastCard = null;
    };
    Promise.all(mine.map(function (a) { return a.finished; })).then(cleanup, cleanup);
  });
}
