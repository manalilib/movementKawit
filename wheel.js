/* Leader Hub: Raffle wheel. Loaded after app.js and driven through window.CCFHub.
   Leader only. The winner is chosen with crypto.getRandomValues BEFORE the animation starts;
   the animation only reveals a result that is already decided. */
(function () {
  'use strict';
  var hub = window.CCFHub;
  if (!hub) return;
  var $ = function (id) { return document.getElementById(id); };
  var el = hub.el, toast = hub.toast;

  var MAX_SEGMENTS = 40;          // above this a wheel is unreadable, so a name reel is used instead
  var SPIN_MS = 5000;
  var STORE_KEY = 'ccf_wheel_v1';
  var PALETTE = [
    { bg: '#a4161a', fg: '#ffffff' }, { bg: '#ffffff', fg: '#1f2a30' }, { bg: '#166534', fg: '#ffffff' },
    { bg: '#0b7285', fg: '#ffffff' }, { bg: '#f2b705', fg: '#1f1700' }, { bg: '#111827', fg: '#ffffff' }
  ];

  /* ---------- pure logic (no DOM): also exposed on window.CCFWheel for tests ---------- */
  function fold(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function lines(s) {
    return String(s || '').split(/\r?\n/).map(function (x) { return x.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
  }
  function shortName(n) {
    var p = String(n || '').trim().split(/\s+/).filter(Boolean);
    return p.length > 1 ? p[0] + ' ' + p[p.length - 1].charAt(0) + '.' : (p[0] || '');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /** Unbiased integer in [0, n) using rejection sampling over a 32-bit random value. */
  function pickIndex(n) {
    n = Math.floor(n);
    if (!(n > 0)) return 0;
    var c = window.crypto || window.msCrypto;
    if (!c || !c.getRandomValues) return Math.floor(Math.random() * n);
    var limit = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    do { c.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % n;
  }

  /** src: { members:[{id,name,checkedIn}], rsvps:[{id,name,adults,kids,status,memberId,arrivedCount}] }
   *  o:   { useMembers, guestAdults, guestKids, typed, exclude, blocked:{key:true} }
   *  One entry per person: a person is added once, whatever source they come from. */
  function buildPool(src, o) {
    var map = {}, entries = [], seen = {};
    var c = { members: 0, rsvpHosts: 0, adults: 0, kids: 0, typed: 0, excluded: 0, blocked: 0, dupes: 0 };
    var ex = {};
    lines(o.exclude).forEach(function (n) { ex[fold(n)] = true; });
    var blocked = o.blocked || {};
    function add(key, name, person, bucket) {
      if (map[key]) return;
      var f = person ? fold(name) : '';
      if (blocked[key]) { if (person) seen[f] = true; c.blocked++; return; }   // remember the name: the same person may arrive under another key
      if (person) {
        if (seen[f]) { c.dupes++; return; }
        if (ex[f]) { c.excluded++; seen[f] = true; return; }
        seen[f] = true;
      }
      map[key] = true;
      entries.push({ key: key, name: name, kind: bucket });
      c[bucket]++;
    }
    if (o.useMembers) {
      (src.members || []).forEach(function (m) { if (m.checkedIn) add('m:' + m.id, m.name, true, 'members'); });
    }
    (src.rsvps || []).forEach(function (r) {
      if (r.status === 'Cancelled' || !(r.arrivedCount > 0)) return;
      if (o.useMembers) add(r.memberId ? 'm:' + r.memberId : 'r:' + r.id, r.name, true, 'rsvpHosts');
      var guests = Math.max(0, r.arrivedCount - 1);
      var aG = Math.min(guests, Math.max(0, r.adults - 1));
      var kG = Math.min(guests - aG, r.kids);
      aG += guests - aG - kG;                       // anyone beyond what they signed up for counts as an adult
      if (o.guestAdults) for (var i = 1; i <= aG; i++) add('g:' + r.id + ':a' + i, 'Guest of ' + shortName(r.name) + ' (' + i + ')', false, 'adults');
      if (o.guestKids) for (var j = 1; j <= kG; j++) add('g:' + r.id + ':k' + j, 'Kid guest of ' + shortName(r.name) + ' (' + j + ')', false, 'kids');
    });
    lines(o.typed).forEach(function (n) { add('t:' + fold(n), n.slice(0, 60), true, 'typed'); });
    return { entries: entries, counts: c };
  }

  window.CCFWheel = { buildPool: buildPool, pickIndex: pickIndex, fold: fold, shortName: shortName, MAX_SEGMENTS: MAX_SEGMENTS };

  /* ---------- state ---------- */
  var SVGNS = 'http://www.w3.org/2000/svg';
  var spinMs = SPIN_MS;
  var src = { members: [], rsvps: [] };
  var eventKey = 'general';
  var eventTitle = '';
  var loaded = false;
  var timer = null, spinning = false, spinTimers = [], rot = 0, armedClear = null;
  var store = null;            // { draws:[], typed, exclude, prize } for the current event
  var lastPool = [];

  function readAll() { var o = hub.lsGet(STORE_KEY, null); return o && typeof o === 'object' ? o : {}; }
  function loadStore() {
    var all = readAll(), s = all[eventKey] || {};
    store = { draws: Array.isArray(s.draws) ? s.draws : [], typed: s.typed || '', exclude: s.exclude || '', prize: s.prize || '' };
  }
  function saveStore() { var all = readAll(); all[eventKey] = store; hub.lsSet(STORE_KEY, all); }
  function reduced() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }

  /* ---------- pool ---------- */
  function blockedMap() {
    var b = {};
    store.draws.forEach(function (d) { if (d.key && ($('wh-norepeat').checked || d.void)) b[d.key] = true; });
    return b;
  }
  function options() {
    return {
      useMembers: $('wh-src-members').checked, guestAdults: $('wh-guest-adults').checked, guestKids: $('wh-guest-kids').checked,
      typed: $('wh-typed').value, exclude: $('wh-exclude').value, blocked: blockedMap()
    };
  }
  function currentPool() { return buildPool(src, options()); }

  /* ---------- wheel drawing ---------- */
  function pt(r, a) { var t = a * Math.PI / 180; return (r * Math.sin(t)).toFixed(3) + ' ' + (-r * Math.cos(t)).toFixed(3); }
  function mk(tag, attrs, text) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function drawWheel(entries) {
    var g = $('wh-rot'), n = entries.length;
    g.innerHTML = '';
    var big = n > MAX_SEGMENTS;
    $('wh-svg').hidden = big;
    $('wh-reel').hidden = !big;
    $('wh-svg').setAttribute('aria-label', n ? 'Raffle wheel with ' + plural(n, 'name') : 'Raffle wheel with no names yet');
    if (big) return;
    if (!n) {
      g.appendChild(mk('circle', { r: 100, fill: '#e6edf0', stroke: '#9fb0b8', 'stroke-width': 1 }));
      g.appendChild(mk('text', { x: 0, y: 2, 'text-anchor': 'middle', 'font-size': 7, fill: '#3d4a52', 'font-weight': 700 }, 'No names yet'));
      return;
    }
    if (n === 1) {
      g.appendChild(mk('circle', { r: 100, fill: PALETTE[0].bg }));
      g.appendChild(mk('text', { x: 0, y: 2, 'text-anchor': 'middle', 'font-size': 8, fill: PALETTE[0].fg, 'font-weight': 700 }, entries[0].name.slice(0, 22)));
      return;
    }
    var seg = 360 / n, fs = n <= 8 ? 8 : n <= 12 ? 7 : n <= 20 ? 5.8 : n <= 28 ? 4.6 : 3.6, maxc = n <= 8 ? 20 : n <= 12 ? 19 : n <= 20 ? 17 : n <= 28 ? 16 : 14;
    entries.forEach(function (e, i) {
      var a0 = i * seg, a1 = (i + 1) * seg, col = PALETTE[i % PALETTE.length];
      if (i === n - 1 && n % PALETTE.length === 1) col = PALETTE[2];      // never let the last slice match the first
      g.appendChild(mk('path', { d: 'M0 0 L' + pt(100, a0) + ' A100 100 0 0 1 ' + pt(100, a1) + ' Z', fill: col.bg, stroke: 'rgba(0,0,0,.18)', 'stroke-width': .4 }));
      var name = e.name.length > maxc ? e.name.slice(0, maxc - 1) + '\u2026' : e.name;
      g.appendChild(mk('text', { transform: 'rotate(' + ((i + .5) * seg - 90).toFixed(2) + ')', x: 94, y: 0, dy: '.35em', 'text-anchor': 'end', 'font-size': fs, 'font-weight': 700, fill: col.fg }, name));
    });
  }

  /* ---------- setup panel ---------- */
  function renderSetup() {
    var pool = currentPool();
    lastPool = pool.entries;
    var full = buildPool(src, { useMembers: true, guestAdults: true, guestKids: true, typed: '', exclude: '', blocked: {} }).counts;
    var c = pool.counts, n = pool.entries.length;
    $('wh-count').textContent = n ? plural(n, 'name') + ' in the draw' : 'No names in the draw yet';
    var parts = [];
    var here = c.members + c.rsvpHosts;
    if (here) parts.push(here + ' checked in');
    if (c.adults) parts.push(plural(c.adults, 'extra adult'));
    if (c.kids) parts.push(plural(c.kids, 'kid'));
    if (c.typed) parts.push(c.typed + ' typed');
    if (c.excluded) parts.push(c.excluded + ' left out');
    if (c.blocked) parts.push(plural(c.blocked, 'winner') + ' already drawn');
    if (c.dupes) parts.push(plural(c.dupes, 'repeat name') + ' skipped');
    $('wh-break').textContent = parts.join(' · ');
    $('wh-n-adults').textContent = '(' + full.adults + ' available)';
    $('wh-n-kids').textContent = '(' + full.kids + ' available)';
    $('wh-sub').textContent = eventTitle ? eventTitle + '. Pick winners fairly from the people here today.' : 'Pick winners fairly from the people here today.';
    $('wh-loaded').textContent = loaded ? '' : 'Loading names…';
    var ol = $('wh-entries');
    ol.innerHTML = '';
    pool.entries.forEach(function (e) { ol.appendChild(el('li', '', e.name)); });
    if (!spinning) { drawWheel(pool.entries); $('wh-spin').disabled = !n; }
    $('wh-spin').firstChild.textContent = store.draws.length ? 'Spin again' : 'Spin';
  }

  function load(silent) {
    if (!hub.hasPin() || spinning) return Promise.resolve();
    if (!silent) $('wh-loaded').textContent = 'Refreshing…';
    var rosterP = hub.api('leaderGetRoster', {}).then(function (res) { return res && res.ok ? res.members || [] : null; }).catch(function () { return null; });
    var rsvpP = hub.api('leaderRsvpList', { eventKey: '' }).then(function (res) { return res && res.ok ? res : { none: true }; }).catch(function () { return { none: true }; });
    return Promise.all([rosterP, rsvpP]).then(function (r) {
      if (!hub.hasPin()) return;
      if (r[0]) src.members = r[0];
      var rs = r[1];
      var key = rs.event ? rs.event.key : 'general';
      if (key !== eventKey || !store) { eventKey = key; loadStore(); applyStore(); }
      eventTitle = rs.event ? rs.event.title : '';
      src.rsvps = rs.rsvps || [];
      loaded = !!r[0];
      $('wh-loaded').textContent = loaded ? 'Updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : 'Could not load names. Retrying…';
      renderSetup();
    }).then(schedule);
  }
  function schedule() {
    clearTimeout(timer); timer = null;
    if (!hub.hasPin() || document.hidden || hub.tab() !== 'wheel') return;
    timer = setTimeout(function () { load(true); }, 20000);
  }
  function applyStore() {
    $('wh-typed').value = store.typed; $('wh-exclude').value = store.exclude; $('wh-prize').value = store.prize;
    renderHistory();
  }

  /* ---------- winners list ---------- */
  function renderHistory() {
    var ol = $('wh-hist');
    ol.innerHTML = '';
    if (!store.draws.length) { ol.appendChild(el('li', 'muted', 'No winners yet.')); }
    store.draws.forEach(function (d) {
      var li = el('li', d.void ? 'is-void' : '');
      li.appendChild(el('b', '', d.name));
      var bits = [];
      if (d.prize) bits.push(d.prize);
      if (d.void) bits.push('not here, redrawn');
      else if (d.redraw) bits.push('redraw');
      if (bits.length) li.appendChild(document.createTextNode(' \u2013 ' + bits.join(' \u00b7 ')));
      ol.appendChild(li);
    });
    var last = store.draws[store.draws.length - 1];
    $('wh-redraw').hidden = !last || !!last.void;
    var unsaved = store.draws.filter(function (d) { return !d.saved && !d.void; }).length;
    $('wh-saved-note').textContent = store.draws.length ? (unsaved ? plural(unsaved, 'winner') + ' not saved to the Sheet yet.' : 'All winners are saved to the Sheet.') : '';
    $('wh-save').disabled = !unsaved;
    $('wh-csv').disabled = !store.draws.length;
    $('wh-clear').disabled = !store.draws.length;
  }
  function announce(d) {
    var box = $('wh-winner');
    box.innerHTML = '';
    box.appendChild(el('span', 'wh-w-label', d.prize ? 'Winner of ' + d.prize : 'Winner'));
    box.appendChild(el('span', 'wh-w-name', d.name));
    box.setAttribute('data-on', '1');
  }

  /* ---------- the draw ---------- */
  function beep() {
    if (!$('wh-sound').checked) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC(), t = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * .13);
        g.gain.exponentialRampToValueAtTime(0.25, t + i * .13 + .03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * .13 + .4);
        o.connect(g); g.connect(ctx.destination);
        o.start(t + i * .13); o.stop(t + i * .13 + .45);
      });
      setTimeout(function () { try { ctx.close(); } catch (e) { /* ignore */ } }, 1500);
    } catch (e) { /* sound is optional */ }
  }
  function later(fn, ms) { var t = setTimeout(fn, ms); spinTimers.push(t); return t; }
  function setSpinUi(on) {
    spinning = on;
    $('wh-spin').disabled = on || !lastPool.length;
    $('wh-redraw').disabled = on;
    $('wh-spin').firstChild.textContent = on ? 'Spinning\u2026' : (store.draws.length ? 'Spin again' : 'Spin');
    $('wh-stage').setAttribute('aria-busy', on ? 'true' : 'false');
  }

  function spin(isRedraw) {
    if (spinning || !hub.hasPin()) return;
    var last = store.draws[store.draws.length - 1];
    if (isRedraw) {
      if (!last || last.void) return;
      last.void = true;
      renderSetup();
      if (!lastPool.length) { last.void = false; renderSetup(); toast('Nobody else is left to draw.', 'warn'); return; }
    } else {
      renderSetup();
    }
    var pool = lastPool.slice();
    if (!pool.length) { toast('There are no names in the draw yet.', 'warn'); return; }

    // The winner is decided here, once, by an unbiased random pick. Nothing below can change it.
    var idx = pickIndex(pool.length), w = pool[idx];
    var prize = $('wh-prize').value.replace(/\s+/g, ' ').trim();
    $('wh-winner').innerHTML = '';
    $('wh-winner').removeAttribute('data-on');
    setSpinUi(true);

    function finish() {
      var d = { n: store.draws.length + 1, key: w.key, name: w.name, prize: prize, pool: pool.length, redraw: !!isRedraw, at: new Date().toISOString() };
      store.draws.push(d);
      saveStore();
      setSpinUi(false);
      announce(d);
      renderHistory();
      renderSetup();
      beep();
      if (!reduced()) $('wh-stage').classList.add('wh-won');
      later(function () { $('wh-stage').classList.remove('wh-won'); }, 2500);
      schedule();
    }

    var n = pool.length, g = $('wh-rot');
    var seg = 360 / n, jitter = (Math.random() - .5) * seg * .6;                 // cosmetic only: stays inside the winner's slice
    var target = (((-(idx + .5) * seg + jitter) % 360) + 360) % 360;
    var next = Math.ceil(rot / 360) * 360 + 360 * 6 + target;

    if (reduced() || spinMs <= 0) {
      if (n <= MAX_SEGMENTS) { g.style.transition = 'none'; rot = next; g.style.transform = 'rotate(' + rot + 'deg)'; }
      else { $('wh-reel').textContent = w.name; }
      finish();
      return;
    }
    if (n > MAX_SEGMENTS) {
      var reel = $('wh-reel'), steps = 30, weights = [], sum = 0, i;
      for (i = 0; i < steps; i++) { var wt = Math.pow(i + 1, 2); weights.push(wt); sum += wt; }
      var at = 0;
      for (i = 0; i < steps; i++) {
        at += spinMs * weights[i] / sum;
        (function (k, t) {
          later(function () { reel.textContent = k === steps - 1 ? w.name : pool[pickIndex(n)].name; reel.classList.toggle('flip', k % 2 === 0); }, t);
        })(i, at);
      }
      later(finish, at + 250);
      return;
    }
    g.style.transition = 'transform ' + spinMs + 'ms cubic-bezier(.12,.62,.1,1)';
    g.style.transform = 'rotate(' + next + 'deg)';
    rot = next;
    later(finish, spinMs + 150);
  }

  /* ---------- buttons ---------- */
  $('wh-spin').addEventListener('click', function () { spin(false); });
  $('wh-redraw').addEventListener('click', function () { spin(true); });
  ['wh-src-members', 'wh-guest-adults', 'wh-guest-kids', 'wh-norepeat'].forEach(function (id) {
    $(id).addEventListener('change', renderSetup);
  });
  $('wh-typed').addEventListener('input', function () { store.typed = $('wh-typed').value; saveStore(); renderSetup(); });
  $('wh-exclude').addEventListener('input', function () { store.exclude = $('wh-exclude').value; saveStore(); renderSetup(); });
  $('wh-prize').addEventListener('input', function () {
    store.prize = $('wh-prize').value; saveStore();
    $('wh-prize-show').textContent = store.prize.trim() ? 'Prize: ' + store.prize.trim() : '';
  });
  $('wh-refresh').addEventListener('click', function () { load(false); });

  $('wh-csv').addEventListener('click', function () {
    if (!store.draws.length) return;
    var lines = [['Draw #', 'Prize', 'Winner', 'Pool size', 'Redraw', 'Not here', 'Time'].map(hub.csvCell).join(',')];
    store.draws.forEach(function (d) {
      lines.push([d.n, d.prize, d.name, d.pool, d.redraw ? 'Yes' : '', d.void ? 'Yes' : '', d.at].map(hub.csvCell).join(','));
    });
    hub.download(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'raffle-' + eventKey + '-' + new Date().toISOString().slice(0, 10) + '.csv');
    toast('Exported ' + plural(store.draws.length, 'draw') + '.', 'success');
  });

  $('wh-save').addEventListener('click', function () {
    var btn = $('wh-save');
    var todo = store.draws.filter(function (d) { return !d.saved && !d.void; });   // "not here" winners are not real winners
    if (!todo.length || btn.disabled) return;
    hub.setBusy(btn, true);
    var batch = todo.slice(0, 50);
    hub.api('leaderLogDraws', {
      eventKey: eventKey,
      draws: batch.map(function (d) { return { n: d.n, prize: d.prize, winner: d.name, pool: d.pool, redraw: !!d.redraw }; })
    }).then(function (res) {
      if (!res.ok) { toast(res.error || 'Could not save the winners.', 'warn'); return; }
      batch.forEach(function (d) { d.saved = true; });
      saveStore(); renderHistory();
      toast('Saved ' + plural(res.saved, 'winner') + ' to the Sheet.', 'success');
    }).catch(function () { hub.netError(); }).then(function () { hub.setBusy(btn, false); renderHistory(); });
  });

  $('wh-clear').addEventListener('click', function () {
    var btn = $('wh-clear');
    if (btn.disabled || spinning) return;
    if (!armedClear) {
      btn.textContent = 'Sure? This clears the winners';
      armedClear = setTimeout(function () { armedClear = null; btn.textContent = 'Start a new raffle'; }, 4000);
      return;
    }
    clearTimeout(armedClear); armedClear = null;
    btn.textContent = 'Start a new raffle';
    store.draws = []; saveStore();
    $('wh-winner').innerHTML = ''; $('wh-winner').removeAttribute('data-on');
    renderHistory(); renderSetup();
    toast('Winners cleared. Everyone is back in the draw.', 'success');
  });

  /* ---------- TV mode ---------- */
  function tvOn(on) {
    var st = $('wh-stage');
    st.classList.toggle('wh-tv', on);
    document.body.classList.toggle('wh-tv-open', on);
    $('wh-tv').hidden = on;
    $('wh-tv-exit').hidden = !on;
    if (on) {
      $('wh-prize-show').textContent = $('wh-prize').value.trim() ? 'Prize: ' + $('wh-prize').value.trim() : '';
      try { if (st.requestFullscreen) st.requestFullscreen().catch(function () {}); } catch (e) { /* optional */ }
      $('wh-spin').focus();
    } else {
      try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) { /* optional */ }
      $('wh-tv').focus();
    }
  }
  $('wh-tv').addEventListener('click', function () { tvOn(true); });
  $('wh-tv-exit').addEventListener('click', function () { tvOn(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('wh-stage').classList.contains('wh-tv')) tvOn(false); });
  document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement && $('wh-stage').classList.contains('wh-tv')) tvOn(false); });

  /* ---------- hub hooks ---------- */
  hub.onTab.wheel = function () { renderSetup(); renderHistory(); load(true); };
  hub.onReset.push(function () {
    clearTimeout(timer); timer = null;
    spinTimers.forEach(clearTimeout); spinTimers = [];
    if (armedClear) { clearTimeout(armedClear); armedClear = null; $('wh-clear').textContent = 'Start a new raffle'; }
    spinning = false; loaded = false; src = { members: [], rsvps: [] }; lastPool = [];
    if ($('wh-stage').classList.contains('wh-tv')) tvOn(false);
    $('wh-stage').classList.remove('wh-won');
    $('wh-winner').innerHTML = ''; $('wh-winner').removeAttribute('data-on');
    $('wh-entries').innerHTML = '';
    $('wh-count').textContent = 'Loading\u2026';
    $('wh-break').textContent = '';
    $('wh-sound').checked = false;
    $('wh-rot').style.transition = 'none'; $('wh-rot').style.transform = ''; rot = 0;
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && hub.hasPin() && hub.tab() === 'wheel') load(true);
  });

  window.CCFWheel.setSpinMs = function (ms) { spinMs = ms; };
  loadStore();
  applyStore();
  $('wh-prize-show').textContent = store.prize.trim() ? 'Prize: ' + store.prize.trim() : '';
})();
