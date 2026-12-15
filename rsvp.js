/* Public RSVP page. Separate from app.js so it can never affect check-in.
   Talks to the two PUBLIC actions only (rsvpInfo, rsvpSubmit). No passcode is ever sent. */
(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var DEMO = !CFG.API_URL;
  if (DEMO) document.getElementById('demo-ribbon').hidden = false;
  var $ = function (id) { return document.getElementById(id); };
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  var info = null;          // last rsvpInfo response
  var shownAt = 0;          // when the form became visible (for the minimum-fill-time check)
  var chosenCat = '';
  var pendingRid = '';      // reused on network retries so the server never double-writes
  var lastKey = '';

  /* ---------- helpers ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function newRid() { return 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function normalizePhone(s) {
    var d = String(s || '').replace(/\D/g, '');
    if (d.length === 12 && d.indexOf('63') === 0) return '0' + d.slice(2);
    if (d.length === 10 && d.charAt(0) === '9') return '0' + d;
    return d;
  }
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }

  /** "2026-12-19" to "Saturday, December 19, 2026". Pure string maths, so the device time zone cannot shift it. */
  function fmtDate(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(s || '');
    var dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
    return DAYS[dow] + ', ' + MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
  }
  /** "2026-12-18 23:59" to "Friday, December 18, 2026, 11:59 PM". */
  function fmtDeadline(s) {
    var m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
    if (!m) return '';
    var h = m[2] == null ? 23 : +m[2], mi = m[3] == null ? '59' : m[3];
    var ap = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12 || 12;
    return fmtDate(m[1]) + ', ' + h12 + ':' + mi + ' ' + ap;
  }

  function setBusy(btn, busy) { btn.disabled = busy; btn.classList.toggle('loading', busy); }

  function show(id) {
    ['rs-loading', 'rs-closed', 'rs-form-screen', 'rs-done'].forEach(function (s) { $(s).hidden = s !== id; });
    var h = $(id).querySelector('h1');
    if (h) { try { h.focus({ preventScroll: false }); } catch (e) { h.focus(); } }
    window.scrollTo(0, 0);
  }

  /* ---------- API (public: no passcode) ---------- */
  function rsvpApi(action, data) {
    if (DEMO) return window.DEMO_API(action, data);
    var ctrl = new AbortController();
    var to = setTimeout(function () { ctrl.abort(); }, 25000);
    return fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },     // avoids a CORS preflight
      body: JSON.stringify({ action: action, data: data }),
      signal: ctrl.signal
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).finally(function () { clearTimeout(to); });
  }

  /* ---------- screens ---------- */
  function showClosed(res) {
    $('rs-closed-msg').textContent = (res && res.message) || 'RSVP is closed. Walk-ins are welcome!';
    var ev = $('rs-closed-event');
    if (res && res.title) {
      ev.textContent = res.title + (res.date ? ' · ' + fmtDate(res.date) : '');
      ev.hidden = false;
    } else ev.hidden = true;
    show('rs-closed');
  }

  function renderCats(cats, current) {
    var host = $('rs-cats');
    host.innerHTML = '';
    cats.forEach(function (c) {
      var b = el('button', 'rs-cat');
      b.type = 'button';
      b.setAttribute('aria-pressed', c.name === current ? 'true' : 'false');
      b.appendChild(el('span', 'rs-cat-name', c.name));
      var left = c.target > 0 ? Math.max(0, c.target - c.covered) : 0;
      var note = '';
      if (c.target > 0) note = left > 0 ? c.covered + ' of ' + c.target + ' covered' : 'Covered, thank you!';
      if (note) {
        var n = el('span', 'rs-cat-note' + (c.target > 0 && left > 0 ? ' need' : ''), note);
        b.appendChild(n);
      }
      b.addEventListener('click', function () {
        chosenCat = chosenCat === c.name ? '' : c.name;
        renderCats(cats, chosenCat);
        $('rs-dish-wrap').hidden = !chosenCat;
        if (chosenCat) $('rs-dish').focus();
      });
      host.appendChild(b);
    });
    if (!cats.length) $('rs-food-hint').textContent = 'No food sign-up for this event.';
    $('rs-dish-wrap').hidden = !current;
  }

  function showForm(res) {
    info = res;
    lastKey = 'ccf_rsvp_last_' + res.key;
    $('rs-title').textContent = res.title || 'Event';
    $('rs-date').textContent = fmtDate(res.date);
    var dl = fmtDeadline(res.deadline);
    $('rs-deadline').textContent = dl ? 'Please RSVP by ' + dl + '.' : '';
    $('rs-deadline').hidden = !dl;

    // Prefill from this device's own last RSVP (never from the server).
    var last = lsGet(lastKey);
    if (last) {
      $('rs-name').value = last.name || '';
      $('rs-contact').value = last.contact || '';
      $('rs-adults').value = last.adults || 1;
      $('rs-kids').value = last.kids || 0;
      $('rs-notes').value = last.notes || '';
      $('rs-dish').value = last.dish || '';
      chosenCat = last.category || '';
    } else chosenCat = '';
    renderCats(res.categories || [], chosenCat);
    shownAt = Date.now();
    show('rs-form-screen');
  }

  function showDone(res) {
    $('rs-done-msg').textContent = (res.status === 'updated' ? 'Your RSVP has been updated.' : 'Thank you, ' + res.name.split(' ')[0] + '! Your RSVP is saved.') +
      ' We look forward to seeing you.';
    var ul = $('rs-summary');
    ul.innerHTML = '';
    function row(k, v) {
      var li = el('li');
      li.appendChild(el('span', 'k', k));
      li.appendChild(el('span', 'v', v));
      ul.appendChild(li);
    }
    row('Event', res.title + (res.date ? ' · ' + fmtDate(res.date) : ''));
    row('Name', res.name);
    row('Guests', res.adults + (res.adults === 1 ? ' adult' : ' adults') + (res.kids ? ', ' + res.kids + (res.kids === 1 ? ' kid' : ' kids') : ''));
    if (res.category) row('Bringing', res.category + (res.dish ? ': ' + res.dish : ''));
    show('rs-done');
  }

  /* ---------- form ---------- */
  function clearErrors() {
    document.querySelectorAll('.err').forEach(function (n) { n.textContent = ''; });
    document.querySelectorAll('.field.invalid').forEach(function (n) { n.classList.remove('invalid'); });
  }
  function fieldError(id, msg) {
    $(id).closest('.field').classList.add('invalid');
    $('err-' + id).textContent = msg;
  }

  function validate(d) {
    clearErrors();
    var first = null;
    function bad(id, msg) { fieldError(id, msg); if (!first) first = id; }
    if (d.name.length < 2) bad('rs-name', 'Please enter your name.');
    if (!/^09\d{9}$/.test(normalizePhone(d.contact))) bad('rs-contact', 'Enter a valid mobile number, e.g. 09171234567.');
    var a = Number(d.adults);
    if (!d.adults || !isFinite(a) || a < 1 || a > 20 || Math.floor(a) !== a) bad('rs-adults', 'Enter 1 to 20.');
    var k = d.kids === '' ? 0 : Number(d.kids);
    if (!isFinite(k) || k < 0 || k > 20 || Math.floor(k) !== k) bad('rs-kids', 'Enter 0 to 20.');
    if (!d.consent) bad('rs-consent', 'Please agree to continue.');
    if (first) $(first).focus();
    return !first;
  }

  function readForm() {
    var g = function (id) { return ($(id).value || '').trim().replace(/\s+/g, ' '); };
    return {
      name: g('rs-name'), contact: g('rs-contact'), adults: g('rs-adults'), kids: g('rs-kids'),
      category: chosenCat, dish: chosenCat ? g('rs-dish') : '', notes: g('rs-notes'),
      website: $('rs-website').value, consent: $('rs-consent').checked
    };
  }

  $('rs-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('rs-submit');
    if (btn.disabled) return;
    var d = readForm();
    $('err-rs-form').textContent = '';
    if (!validate(d)) return;
    if (!pendingRid) pendingRid = newRid();
    var payload = {
      name: d.name, contact: normalizePhone(d.contact), adults: Number(d.adults), kids: d.kids === '' ? 0 : Number(d.kids),
      category: d.category, dish: d.dish, notes: d.notes, website: d.website, consent: true,
      rid: pendingRid, fillMs: Date.now() - shownAt
    };
    setBusy(btn, true);
    rsvpApi('rsvpSubmit', payload).then(function (res) {
      if (!res.ok) {
        pendingRid = '';                         // a server "no" is a new attempt next time
        $('err-rs-form').textContent = res.error || 'Could not save your RSVP. Please try again.';
        return;
      }
      if (res.closed) { pendingRid = ''; showClosed(Object.assign({ title: info && info.title, date: info && info.date }, res)); return; }
      pendingRid = '';
      lsSet(lastKey, {
        name: payload.name, contact: payload.contact, adults: payload.adults, kids: payload.kids,
        category: payload.category, dish: payload.dish, notes: payload.notes
      });
      showDone(res);
    }).catch(function () {
      // Keep pendingRid: pressing Send again is safe, the server answers a repeated id with the first result.
      $('err-rs-form').textContent = 'Connection problem. Your answers are still here. Please check your internet and press Send again.';
    }).then(function () { setBusy(btn, false); });
  });

  $('rs-change').addEventListener('click', function () {
    $('rs-consent').checked = false;
    shownAt = Date.now() - 3000;      // already filled once, so the speed check does not apply to edits
    pendingRid = '';
    show('rs-form-screen');
  });

  /* ---------- start ---------- */
  function start() {
    show('rs-loading');
    $('rs-loading-msg').textContent = 'Loading event details…';
    rsvpApi('rsvpInfo', {}).then(function (res) {
      if (!res || !res.ok) throw new Error('bad');
      if (res.none || !res.open) { showClosed(res); return; }
      showForm(res);
    }).catch(function () {
      show('rs-loading');
      $('rs-loading-msg').textContent = '';
      var p = $('rs-loading-msg');
      p.appendChild(document.createTextNode('We could not load the event. Please check your internet. '));
      var b = el('button', 'btn ghost', 'Try again');
      b.type = 'button';
      b.addEventListener('click', start);
      p.appendChild(b);
    });
  }

  if (window.CCFSeason) {
    window.CCFSeason.init({ greetings: [
      { parent: $('rs-form-screen'), before: $('rs-form-screen').firstChild, lead: 'Maligayang Pasko!', rest: 'Come celebrate with the MoveMent family.' }
    ] });
  }
  start();
})();
