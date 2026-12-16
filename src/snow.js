/* ════════════════════════════════════════════════════════════════════
 * snow.js: seasonal snowfall on the home screen.
 *
 * - One canvas over the menu (under the sticky header, clicks pass through).
 * - Three depth layers: far flakes are small, faint and slow; near flakes are
 *   larger and faster. A slow wind gust drifts the whole field, and flakes
 *   near a mouse pointer drift aside.
 * - Near-layer flakes that hit the top edge of a puzzle card settle there and
 *   build a small snow cap. Hovering a card shakes its cap loose.
 * - Runs only while the menu screen is showing and the tab is visible.
 *   Off under prefers-reduced-motion, off outside Dec-Feb (?snow=1 forces it
 *   on, ?snow=0 off), and the header snowflake button turns it off for good
 *   (saved in localStorage).
 * ════════════════════════════════════════════════════════════════════ */

var STORE_KEY = 'dp2d.snow';
var MAX_CAP = 7;          // px, tallest a snow cap gets
var BIN = 4;              // px per height-map bin along a card's top edge

var canvas, ctx, screenEl, btn;
var W = 0, H = 0, dpr = 1;
var flakes = [], bits = [];
var caps = new WeakMap(); // card element -> { bins: Float32Array, w }
var raf = 0, last = 0, t = 0;
var pointer = { x: -9999, y: -9999 };
var dark = false;
var ox = 0, vx = 0;       // home screen's sideways offset (px) and speed (px/s) while it slides

function seasonOn() {
  var q = new URLSearchParams(location.search).get('snow');
  if (q === '1') return true;
  if (q === '0') return false;
  var m = new Date().getMonth();
  return m === 11 || m === 0 || m === 1;
}
function reduced() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function userWants() {
  try { return localStorage.getItem(STORE_KEY) !== 'off'; } catch (e) { return true; }
}

function rand(a, b) { return a + Math.random() * (b - a); }

function makeFlake(anywhere) {
  var layer = Math.random() < 0.45 ? 0 : (Math.random() < 0.6 ? 1 : 2);
  var r = [rand(0.7, 1.3), rand(1.3, 2.1), rand(2.1, 3.2)][layer];
  return {
    layer: layer,
    x: rand(-20, W + 20),
    y: anywhere ? rand(-H * 0.1, H) : rand(-40, -6),
    r: r,
    vy: [14, 24, 38][layer] * rand(0.8, 1.2),     // px / s
    phase: rand(0, Math.PI * 2),
    sway: rand(0.6, 1.4),
    a: [0.35, 0.55, 0.8][layer] * rand(0.75, 1),
    dx: 0,
  };
}

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  var want = Math.round(Math.min(160, Math.max(40, W * H / 9000)));
  while (flakes.length < want) flakes.push(makeFlake(true));
  flakes.length = want;
}

/* Cards that can hold snow: on screen and wide enough. */
function visibleCards() {
  var out = [];
  var list = screenEl.querySelectorAll('.pcard');
  for (var i = 0; i < list.length; i++) {
    var r = list[i].getBoundingClientRect();
    if (r.bottom < 0 || r.top > H || r.width < 60) continue;
    out.push({ el: list[i], r: r, hover: list[i].matches(':hover') });
  }
  return out;
}

function capFor(el, w) {
  var c = caps.get(el);
  var n = Math.max(4, Math.round(w / BIN));
  if (!c || c.bins.length !== n) {
    c = { bins: new Float32Array(n), w: w };
    // Start with a light, uneven dusting so the page looks snowed-on at once.
    var seed = rand(0, 10);
    for (var i = 2; i < n - 2; i++) {
      var edge = Math.min(1, Math.min(i, n - 1 - i) / 5);
      c.bins[i] = edge * (1.6 + Math.sin(i * 0.31 + seed) * 0.7 + Math.sin(i * 0.11 + seed * 2) * 0.6);
    }
    caps.set(el, c);
  }
  c.w = w;
  return c;
}

/* A flake lands: spread it as a small mound over nearby bins. */
function settle(cap, fx) {
  var n = cap.bins.length, i = Math.round(fx * (n - 1));
  for (var k = -2; k <= 2; k++) {
    var j = i + k;
    if (j < 1 || j > n - 2) continue;  // keep the rounded corners bare
    var edge = Math.min(j, n - 1 - j) / 4;   // thinner toward the ends
    var add = (k === 0 ? 2 : Math.abs(k) === 1 ? 1.2 : 0.5) * Math.min(1, edge);
    cap.bins[j] = Math.min(MAX_CAP * Math.min(1, edge + 0.2), cap.bins[j] + add);
  }
}

function step(dt) {
  t += dt;
  var wind = Math.sin(t * 0.13) * 10 + Math.sin(t * 0.41 + 1.7) * 5;  // slow gusts
  var cards = visibleCards();

  for (var i = 0; i < flakes.length; i++) {
    var f = flakes[i];
    var px = f.x, py = f.y;
    // Pointer pushes nearby flakes aside, gently.
    var ddx = f.x - pointer.x, ddy = f.y - pointer.y, d2 = ddx * ddx + ddy * ddy;
    if (d2 < 6400) f.dx += (ddx / Math.sqrt(d2 + 1)) * (1 - d2 / 6400) * 90 * dt;
    f.dx *= Math.pow(0.15, dt);
    f.x += (wind * (0.5 + f.layer * 0.35) + Math.sin(t * f.sway + f.phase) * 9 + f.dx) * dt;
    f.y += f.vy * dt;

    // Middle and near flakes settle on card tops.
    if (f.layer >= 1 && Math.abs(ox) < 1) {
      for (var c = 0; c < cards.length; c++) {
        var r = cards[c].r;
        if (py <= r.top && f.y >= r.top && f.x > r.left + 6 && f.x < r.right - 6) {
          if (!cards[c].hover) settle(capFor(cards[c].el, r.width), (f.x - r.left) / r.width);
          flakes[i] = makeFlake(false);
          break;
        }
      }
    }
    if (f.y > H + 10 || f.x < -40 || f.x > W + 40) flakes[i] = makeFlake(false);
  }

  // Hovered cards shed their snow as a little puff; caps also slowly settle smooth.
  for (var c2 = 0; c2 < cards.length; c2++) {
    var rr = cards[c2].r, cap = capFor(cards[c2].el, rr.width), b = cap.bins;
    if (cards[c2].hover) {
      for (var j = 0; j < b.length; j++) {
        if (b[j] > 0.6 && Math.random() < b[j] * 0.08) {
          bits.push({ x: rr.left + (j / (b.length - 1)) * rr.width, y: rr.top - b[j],
            vx: rand(-25, 25), vy: rand(-50, -10), r: rand(1, 2.2), life: 1 });
        }
        b[j] = Math.max(0, b[j] - 18 * dt);
      }
    } else {
      for (var s = 1; s < b.length - 1; s++) b[s] += ((b[s - 1] + b[s + 1]) / 2 - b[s]) * 0.6 * dt;
    }
  }

  for (var k = bits.length - 1; k >= 0; k--) {
    var p = bits[k];
    p.vy += 220 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt * 1.4;
    if (p.life <= 0 || p.y > H) bits.splice(k, 1);
  }
  return cards;
}

function smooth01(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

/* One card's snow cap: a soft drift that thins to nothing at the rounded
   corners and around any label sitting on the edge ("This week" tag). */
function drawCap(cap, card) {
  var b = cap.bins, r = card.r, n = b.length;
  var rad = parseFloat(getComputedStyle(card.el).borderTopLeftRadius) || 12;
  var x0 = r.left + rad * 0.55, x1 = r.right - rad * 0.55, span = x1 - x0;
  if (span < 20) return;
  var tag = card.el.querySelector('.feature-tag');
  var tr = tag ? tag.getBoundingClientRect() : null;
  var STEPS = Math.max(8, Math.round(span / 6)), ys = [], any = false;
  for (var i = 0; i <= STEPS; i++) {
    var u = i / STEPS, x = x0 + u * span;
    var h = b[Math.min(n - 1, Math.round((x - r.left) / r.width * (n - 1)))];
    h *= smooth01(Math.min(x - x0, x1 - x) / 16);          // ends taper to zero
    if (tr) h *= smooth01(Math.max(tr.left - 4 - x, x - tr.right - 4, 0) / 12);
    if (h > 0.3) any = true;
    ys.push(r.top + 1.5 - h);
  }
  if (!any) return;
  ctx.beginPath();
  ctx.moveTo(x0, r.top + 1.5);
  for (var j = 1; j <= STEPS; j++) {
    var xa = x0 + ((j - 1) / STEPS) * span, xb = x0 + (j / STEPS) * span;
    ctx.quadraticCurveTo(xa, ys[j - 1], (xa + xb) / 2, (ys[j - 1] + ys[j]) / 2);
  }
  ctx.lineTo(x1, r.top + 1.5);
  ctx.closePath();
  ctx.shadowColor = dark ? 'rgba(0,0,0,0.35)' : 'rgba(80,94,140,0.45)';
  ctx.shadowBlur = dark ? 4 : 5; ctx.shadowOffsetY = 1;
  ctx.fillStyle = dark ? '#f4f6fb' : '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
}

function draw(cards) {
  ctx.clearRect(0, 0, W, H);
  var rgb = dark ? '255,255,255' : '128,144,186';

  // While the home screen slides, the snow rides along with it and quietly
  // fades: the faster the slide, the fainter the snow, so the motion never
  // turns into a wall of streaks. Trails stay short and thin.
  var motion = smooth01(Math.abs(vx) / 1400);
  var fade = (1 - smooth01(Math.abs(ox) / (W * 0.4))) * (1 - 0.8 * motion);
  var streak = Math.max(-36, Math.min(36, vx * 0.018));
  ctx.fillStyle = ctx.strokeStyle = 'rgb(' + rgb + ')';
  ctx.lineCap = 'round';
  for (var i = 0; i < flakes.length; i++) {
    var f = flakes[i], fx = f.x + ox * (0.85 + f.layer * 0.075);  // far flakes lag a touch
    ctx.globalAlpha = f.a * fade;
    if (ctx.globalAlpha < 0.01) continue;
    if (Math.abs(streak) > 1.5) {
      var len = streak * (0.5 + f.layer * 0.25);
      ctx.lineWidth = f.r * 1.3;
      ctx.beginPath(); ctx.moveTo(fx - len, f.y); ctx.lineTo(fx, f.y); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(fx, f.y, f.r, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  for (var c = 0; c < cards.length; c++) {
    var cap = caps.get(cards[c].el);
    if (cap) drawCap(cap, cards[c]);
  }

  for (var k = 0; k < bits.length; k++) {
    var p = bits[k];
    ctx.globalAlpha = Math.max(0, p.life) * 0.9;
    ctx.fillStyle = dark ? '#ffffff' : '#9aa8cc';
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function frame(now) {
  var dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  var nx = screenEl.getBoundingClientRect().left;
  var nv = dt > 0 ? (nx - ox) / dt : 0;
  vx += (nv - vx) * Math.min(1, dt * 30);
  if (Math.abs(nx) < 0.5 && Math.abs(nv) < 1) vx *= 0.5;
  ox = nx;
  canvas.style.zIndex = screenEl.classList.contains('is-leaving') ? '41' : '';
  draw(step(dt));
  raf = requestAnimationFrame(frame);
}

function shouldRun() {
  return canvas && !screenEl.hidden && !document.hidden && userWants() && !reduced();
}
function sync() {
  dark = document.documentElement.getAttribute('data-theme') === 'dark';
  if (canvas) canvas.style.opacity = userWants() ? '' : '0';
  if (shouldRun()) {
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  } else if (raf) {
    cancelAnimationFrame(raf); raf = 0;
    ctx.clearRect(0, 0, W, H);
  }
  if (btn) {
    var on = userWants();
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Turn off snow' : 'Turn on snow';
    btn.setAttribute('aria-label', btn.title);
  }
}

export function initSnow() {
  screenEl = document.getElementById('screen-menu');
  if (!screenEl || !seasonOn() || reduced()) return;

  canvas = document.createElement('canvas');
  canvas.className = 'menu-snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resize();

  btn = document.getElementById('btn-menu-snow');
  if (btn) {
    btn.hidden = false;
    btn.addEventListener('click', function () {
      try { localStorage.setItem(STORE_KEY, userWants() ? 'off' : 'on'); } catch (e) { /* private mode */ }
      sync();
    });
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'mouse') { pointer.x = e.clientX; pointer.y = e.clientY; }
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', function () { pointer.x = pointer.y = -9999; });
  document.addEventListener('visibilitychange', sync);
  new MutationObserver(sync).observe(screenEl, { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  sync();
}
