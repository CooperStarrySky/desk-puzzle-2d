/* Menu <-> desk transition: one sideways slide.
 * Going in (Play): the whole home screen slides off to the left and the desk
 * slides in behind it from the right, then the pieces settle one after another.
 * Going back (Home): the reverse, the home screen slides right back into place.
 * The home screen's snow (src/snow.js) follows the home screen and streaks.
 * Flip SIDE to 1 to send the home screen right instead.
 * Uses the individual `translate` / `scale` properties so it never fights the
 * `transform` that places every piece. Reduced motion: a short crossfade.
 * Imports: nothing. */

var SIDE = -1;                              // home screen leaves to the left (desk comes in from the right)
var SLIDE = 'cubic-bezier(.65,0,.35,1)';   // ease in and out, like a page being pushed
var DUR = 720;
var IN = 'cubic-bezier(.16,1,.3,1)';
var running = [];
var lastCard = null;

/* Kept for callers: remembers which card was clicked. */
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
   exit beside the next screen without taking up layout. */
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

/* Run after the new screen's own layout pass (the game measures the desk on
   the next two frames), so nothing is measured while it is mid-slide. */
function afterLayout(fn) {
  requestAnimationFrame(function () { requestAnimationFrame(function () { requestAnimationFrame(fn); }); });
}

/**
 * Swap screens with motion. `show` makes the destination visible (and
 * hides the source) exactly as before; this only adds the animation.
 * dir: 'toPlay' or 'toMenu'.
 */
export function transition(dir, menu, play, show) {
  finishAll();
  var token = ++seq;
  // A swap cut short by this one leaves its old screen pinned: release it.
  Array.prototype.forEach.call(document.querySelectorAll('.screen.is-leaving'), function (el) { el.classList.remove('is-leaving'); el.style.top = ''; });
  var toPlay = dir === 'toPlay';
  var from = toPlay ? menu : play, to = toPlay ? play : menu;
  var animate = from && to && !from.hidden && document.body.animate;
  if (!animate) { show(); return; }

  var unpin = pin(from);
  show();
  from.hidden = false; // keep the old screen up while it leaves
  window.scrollTo(0, 0);
  to.style.visibility = 'hidden'; // laid out, but unseen until it has been measured
  document.documentElement.classList.add('is-sliding');
  var calm = reduced();
  if (calm) anim(from, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });

  afterLayout(function () {
    to.style.visibility = '';
    if (token !== seq) return;
    if (calm) {
      anim(to, [{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    } else {
      // Where the home screen sits while the desk is showing.
      var away = SIDE * window.innerWidth;
      var opts = { duration: DUR, easing: SLIDE };
      if (toPlay) {
        anim(menu, [{ translate: '0 0' }, { translate: away + 'px 0' }], opts);
        anim(play, [{ translate: (-away) + 'px 0' }, { translate: '0 0' }], opts);
        dealPieces(play, DUR * 0.55);
      } else {
        anim(play, [{ translate: '0 0' }, { translate: (-away) + 'px 0' }], opts);
        anim(menu, [{ translate: away + 'px 0' }, { translate: '0 0' }], opts);
      }
    }

    // Tidy up when every animation has ended (or was cut short by the next swap).
    var mine = running.slice(), cleaned = false;
    var cleanup = function () {
      if (cleaned) return; cleaned = true;
      mine.forEach(function (a) { try { a.cancel(); } catch (e) { /* */ } });
      running = running.filter(function (a) { return mine.indexOf(a) === -1; });
      if (token === seq) document.documentElement.classList.remove('is-sliding');
      unpin(); lastCard = null;
    };
    Promise.all(mine.map(function (a) { return a.finished; })).then(cleanup, cleanup);
  });
}
