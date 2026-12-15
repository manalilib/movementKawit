/* ---------- SEASONAL THEME: CHRISTMAS (shared by index.html and rsvp.html) ----------
   A white Christmas in December (Manila time). ?theme=christmas forces it on, ?theme=off forces it off.
   To retire it in January: delete this file, its <script> tags, the CCFSeason calls, and the delimited
   block at the end of styles.css. Nothing else depends on it.

   CCFSeason.init({ greetings: [{ parent: Element, before: Node|null, lead: 'text', rest: 'text' }] })
   The header trees are added automatically to `.hero`. Greetings are placed by the page. */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function sv(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  /** A snow-dusted Christmas tree with a gold star. Plain inline SVG, no images. */
  function tree(w) {
    var s = sv('svg', { viewBox: '0 0 32 40', width: w, height: Math.round(w * 1.25), 'aria-hidden': 'true', focusable: 'false' });
    s.appendChild(sv('rect', { x: 14, y: 35, width: 4, height: 5, rx: 1, fill: '#8a5a2b' }));
    s.appendChild(sv('polygon', { points: '16,6 25,18 20,18 28,28 22,28 30,36 2,36 10,28 4,28 12,18 7,18', fill: '#1f8a52' }));
    ['16,6 25,18', '20,18 28,28', '22,28 30,36'].forEach(function (p) {
      s.appendChild(sv('polyline', { points: p, fill: 'none', stroke: '#ffffff', 'stroke-width': 1.7, 'stroke-linecap': 'round', opacity: .95 }));
    });
    s.appendChild(sv('polygon', { points: '16,6 19.2,11 12.8,11', fill: '#ffffff' }));
    [[13, 23, '#f5b301'], [19.5, 24.5, '#9ad1e0'], [10, 32, '#9ad1e0'], [21.5, 31.5, '#f5b301'], [16, 33, '#ffffff']].forEach(function (b) {
      s.appendChild(sv('circle', { cx: b[0], cy: b[1], r: 1.3, fill: b[2] }));
    });
    s.appendChild(sv('polygon', { points: '16,0.4 17.4,3.2 20.4,3.6 18.2,5.7 18.8,8.6 16,7.1 13.2,8.6 13.8,5.7 11.6,3.6 14.6,3.2', fill: '#f5b301' }));
    return s;
  }
  function ribbon(lead, rest) {
    var d = el('div', 'season-greet');
    d.appendChild(tree(26));
    var t = el('span');
    t.appendChild(el('b', '', lead));
    if (rest) t.appendChild(document.createTextNode(' ' + rest));
    d.appendChild(t);
    return d;
  }

  function isOn() {
    var q = new URLSearchParams(location.search).get('theme');
    if (q === 'christmas') return true;
    if (q === 'off') return false;
    var month;
    try { month = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'numeric' }).format(new Date())); }
    catch (e) { month = new Date().getMonth() + 1; }
    return month === 12;
  }

  function init(opts) {
    opts = opts || {};
    var on = isOn();
    var root = document.documentElement;
    if (on) root.setAttribute('data-season', 'christmas'); else root.removeAttribute('data-season');
    document.querySelectorAll('.season-greet, .season-tree').forEach(function (n) { n.remove(); });
    if (!on) return false;

    var hero = document.querySelector('.hero');
    if (hero) {
      ['l', 'r'].forEach(function (side) {
        var w = el('span', 'season-tree ' + side);
        w.appendChild(tree(30));
        hero.appendChild(w);
      });
    }
    (opts.greetings || []).forEach(function (g) {
      if (!g.parent) return;
      g.parent.insertBefore(ribbon(g.lead, g.rest), g.before || null);
    });
    return true;
  }

  window.CCFSeason = { init: init, isOn: isOn };
})();
