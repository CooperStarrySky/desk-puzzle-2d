/* Menu <-> desk transition.
 * Going in: the menu slides away (header up, headline left, archive down) while
 * the clicked puzzle card grows into the desk. The desk then assembles: top bar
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

/* Card -> desk: grow the clicked card to the desk's box, fading out as the
   real desk fades in underneath. */
function flyCard(card, target, ms) {
  if (!card || !target) return;
  var a = card.getBoundingClientRect(), b = target.getBoundingClientRect();
  if (!a.width || !b.width) return;
  var dx = b.left - a.left, dy = b.top - a.top, sx = b.width / a.width, sy = b.height / a.height;
  card.style.transformOrigin = '0 0';
  lastCard = card;
  anim(card, [
    { translate: '0 0', scale: '1 1', opacity: 1 },
    { translate: dx + 'px ' + dy + 'px', scale: sx + ' ' + sy, opacity: 0.85, offset: 0.75 },
    { translate: dx + 'px ' + dy + 'px', scale: sx + ' ' + sy, opacity: 0 }
  ], { duration: ms, easing: 'cubic-bezier(.65,0,.35,1)' });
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

/**
 * Swap screens with motion. `show` makes the destination visible (and
 * hides the source) exactly as before; this only adds the animation.
 * dir: 'toPlay' or 'toMenu'.
 */
export function transition(dir, menu, play, show) {
  finishAll();
  var from = dir === 'toPlay' ? menu : play, to = dir === 'toPlay' ? play : menu;
  var animate = from && to && !from.hidden && document.body.animate;
  if (!animate) { show(); return; }

  var unpin = pin(from);
  show();
  from.hidden = false; // keep the old screen up while it leaves
  window.scrollTo(0, 0);

  if (reduced()) {
    anim(from, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
    anim(to, [{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
  } else if (dir === 'toPlay') {
    // Menu leaves.
    slideOut(q(menu, '.site-head'), '0 -100%', 0, 360);
    slideOut(q(menu, '.hero-copy'), '-160px 0', 0, 420);
    slideOut(q(menu, '.menu-all'), '0 120px', 30, 420);
    slideOut(q(menu, '.home-invite'), '0 160px', 60, 420);
    var card = lastCard && menu.contains(lastCard) ? lastCard : q(menu, '#btn-play-featured');
    var cards = menu.querySelectorAll('.pcard, .puzzle-card');
    Array.prototype.forEach.call(cards, function (c) { if (c !== card && !c.contains(card)) slideOut(c, '0 60px', 0, 340); });
    flyCard(card, q(play, '#play-main'), 640);
    // Desk assembles.
    anim(play, [{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: 180, easing: 'linear' });
    slideIn(q(play, '.play-header'), '0 -100%', 300, 560);
    slideIn(q(play, '#scope-panel'), '-120% 0', 360, 700);
    slideIn(q(play, '.wall-area'), '140px 0', 400, 700);
    slideIn(q(play, '.desk-surface'), '0 60px', 440, 700);
    slideIn(q(play, '#tray-hud'), '0 110%', 500, 720);
    dealPieces(play, 640);
  } else {
    // Desk leaves.
    slideOut(q(play, '.play-header'), '0 -100%', 0, 340);
    slideOut(q(play, '#scope-panel'), '-120% 0', 0, 400);
    slideOut(q(play, '.wall-area'), '140px 0', 0, 400);
    slideOut(q(play, '#piece-layer'), '0 90px', 0, 380);
    slideOut(q(play, '.desk-surface'), '0 60px', 40, 400);
    slideOut(q(play, '#tray-hud'), '0 110%', 40, 400);
    anim(play, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 260 });
    // Menu comes back.
    slideIn(q(menu, '.site-head'), '0 -100%', 260, 560);
    slideIn(q(menu, '.hero-copy'), '-160px 0', 300, 640);
    slideIn(q(menu, '#btn-play-featured'), '0 40px', 340, 640);
    slideIn(q(menu, '.menu-all'), '0 120px', 380, 680);
    slideIn(q(menu, '.home-invite'), '0 160px', 420, 680);
  }

  // Tidy up when every animation has ended (or was cut short by the next swap).
  var mine = running.slice(), flown = lastCard, cleaned = false;
  var cleanup = function () {
    if (cleaned) return; cleaned = true;
    mine.forEach(function (a) { try { a.cancel(); } catch (e) { /* */ } });
    running = running.filter(function (a) { return mine.indexOf(a) === -1; });
    unpin(); if (flown) flown.style.transformOrigin = ''; lastCard = null;
  };
  Promise.all(mine.map(function (a) { return a.finished; })).then(cleanup, cleanup);
}
