(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var KIOSK = new URLSearchParams(location.search).get('kiosk') === '1';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var $ = function (id) { return document.getElementById(id); };
  var screens = ['gate', 'leader', 'home', 'prereg', 'new', 'return', 'dupe', 'update', 'done'];
  var current = 'gate';
  var leaderPin = '';   // kept in memory only while the leader screen is unlocked
  var pendingPayload = null;
  var pendingGroup = 0;     // today's headcount from "I pre-registered", sent along with a registration
  var kioskTimer = null;
  var searchTimer = null;
  var searchSeq = 0;
  var undoTimer = null;
  var liveTimer = null;
  var sheetPerson = null;
  var sheetOpener = null;
  var sheetBusy = false;
  var doneCtx = null;

  /* ---------- Small helpers ---------- */
  function lsGet(key, def) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
  }
  function lsSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* private mode */ } }
  function lsDel(key) { try { localStorage.removeItem(key); } catch (e) { /* private mode */ } }
  function newRid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* unsupported */ } }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function icon(name, cls) {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '#i-' + name);
    s.appendChild(u);
    return s;
  }
  function setBusy(btn, busy) {
    btn.disabled = busy;
    btn.classList.toggle('loading', busy);
  }
  /** 09171234567, +639171234567, 639171234567 and 9171234567 all become 09171234567. */
  function normalizePhone(s) {
    var d = String(s || '').replace(/\D/g, '');
    if (d.length === 12 && d.indexOf('63') === 0) return '0' + d.slice(2);
    if (d.length === 10 && d.charAt(0) === '9') return '0' + d;
    return d;
  }
  function initials(name) {
    var p = String(name).trim().split(/\s+/);
    return ((p[0] || '')[0] || '?').toUpperCase() + ((p.length > 1 ? p[p.length - 1][0] : '') || '').toUpperCase();
  }
  function localNow() {
    var d = new Date();
    return {
      date: d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }),
      time: d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })
    };
  }
  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  /* ---------- Toasts (typed, dismissible) ---------- */
  var TOAST_ICON = { error: 'alert', success: 'ok', info: 'info', warn: 'alert' };
  function toast(msg, kind, opts) {
    kind = kind || 'error';
    opts = opts || {};
    var host = $('toast-host');
    while (host.children.length >= 3) host.removeChild(host.firstChild);
    var t = el('div', 'toast');
    t.setAttribute('data-kind', kind);
    t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    t.appendChild(icon(TOAST_ICON[kind] || 'info', 't-ic'));
    t.appendChild(el('span', 't-msg', msg));
    var timer = null;
    function close() {
      clearTimeout(timer);
      if (!t.parentNode) return;
      t.classList.add('out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 200);
    }
    if (opts.action) {
      var a = el('button', 't-act', opts.action.label);
      a.type = 'button';
      a.addEventListener('click', function () { close(); opts.action.fn(); });
      t.appendChild(a);
    }
    var x = el('button', 't-x');
    x.type = 'button';
    x.setAttribute('aria-label', 'Dismiss message');
    x.appendChild(icon('x'));
    x.addEventListener('click', close);
    t.appendChild(x);
    var sx = null;
    t.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; }, { passive: true });
    t.addEventListener('touchend', function (e) {
      if (sx != null && Math.abs(e.changedTouches[0].clientX - sx) > 50) close();
      sx = null;
    }, { passive: true });
    host.appendChild(t);
    timer = setTimeout(close, opts.ms || (kind === 'error' ? 7000 : 4500));
    return close;
  }
  function netError(err) {
    if (err && err.auth) return;   // already sent back to the passcode screen
    toast('Connection problem. Please check your internet and try again.');
  }

  /* ---------- Passcode (kept for this browser tab only) ---------- */
  var PASS_KEY = 'ccf_event_pass';
  var LEADER_ACTIONS = { leaderLogin: 1, leaderSetPasscode: 1, leaderChangePin: 1 };
  function getPass() { try { return sessionStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) {
    try { if (v) sessionStorage.setItem(PASS_KEY, v); else sessionStorage.removeItem(PASS_KEY); } catch (e) { /* private mode */ }
  }

  /* ---------- API ---------- */
  function rawApi(action, data) {
    var pass = getPass();
    var ctrl = new AbortController();
    var to = setTimeout(function () { ctrl.abort(); }, 25000);
    // text/plain avoids a CORS preflight, which Apps Script does not support.
    return fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, data: data, passcode: pass }),
      signal: ctrl.signal
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).finally(function () { clearTimeout(to); });
  }

  /** If the server rejects the passcode, send the person back to the gate and stop the caller. */
  function api(action, data) {
    return rawApi(action, data).then(function (res) {
      var authFail = !res.ok && (res.code === 'AUTH' || res.code === 'LOCKED' || res.code === 'SETUP');
      if (authFail && !LEADER_ACTIONS[action] && action !== 'verifyPasscode') {
        setPass('');
        showGate(res.error);
        var e = new Error('auth'); e.auth = true; throw e;
      }
      return res;
    });
  }

  /* ---------- Offline queue (check-ins and registrations) ---------- */
  var QKEY = 'ccf_queue_v1';
  var queue = lsGet(QKEY, []);
  if (!Array.isArray(queue)) queue = [];
  var flushing = false;
  var flushTimer = null;
  var flushTries = 0;
  var bannerTimer = null;

  function saveQueue() { lsSet(QKEY, queue); updateBanner(); }
  function updateBanner() {
    var b = $('net-banner');
    clearTimeout(bannerTimer);
    b.innerHTML = '';
    b.removeAttribute('data-kind');
    if (queue.length) {
      b.hidden = false;
      b.appendChild(icon('wifioff'));
      b.appendChild(el('span', '', queue.length + (queue.length === 1 ? ' entry' : ' entries') + ' saved on this device. Will sync when online.'));
    } else if (navigator.onLine === false) {
      b.hidden = false;
      b.appendChild(icon('wifioff'));
      b.appendChild(el('span', '', 'You are offline. Check-ins will be saved on this device.'));
    } else {
      b.hidden = true;
    }
  }
  function flashSynced(n) {
    var b = $('net-banner');
    b.innerHTML = '';
    b.hidden = false;
    b.setAttribute('data-kind', 'ok');
    b.appendChild(icon('ok'));
    b.appendChild(el('span', '', 'Synced ' + n + (n === 1 ? ' saved entry.' : ' saved entries.')));
    bannerTimer = setTimeout(updateBanner, 3500);
  }
  function enqueue(action, data, label) {
    queue.push({ action: action, data: data, label: label || '', t: Date.now() });
    if (queue.length > 200) queue.shift();
    saveQueue();
    scheduleFlush(5000);
  }
  function scheduleFlush(ms) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flushQueue, ms);
  }
  function flushQueue() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (flushing || !queue.length || !getPass()) return;
    flushing = true;
    var done = 0;
    (function next() {
      if (!queue.length) {
        flushing = false; flushTries = 0;
        if (done) { flashSynced(done); refreshLive(); }
        return;
      }
      var item = queue[0];
      api(item.action, item.data).then(function (res) {
        if (res.ok && res.status === 'duplicate' && item.action === 'registerMember') {
          // The person never saw the duplicate prompt (they were offline), so keep their registration rather than lose it.
          item.data = Object.assign({}, item.data, { forceNew: true, rid: newRid() });
          saveQueue();
          return next();
        }
        queue.shift();
        if (res.ok) done++;
        saveQueue();
        next();
      }).catch(function (err) {
        flushing = false;
        if (err && err.auth) return;
        flushTries++;
        scheduleFlush(Math.min(60000, 5000 * Math.pow(2, flushTries - 1)));
      });
    })();
  }
  window.addEventListener('online', function () { updateBanner(); flushQueue(); });
  window.addEventListener('offline', updateBanner);

  /* ---------- Navigation ---------- */
  function showGate(msg) {
    show('gate');
    $('passcode').value = '';
    $('err-passcode').textContent = msg || (CFG.API_URL ? '' : 'Not connected: API_URL is missing in config.js.');
  }

  function show(name) {
    clearTimeout(kioskTimer);
    stopUndo();
    closeSheet(true);
    if (name === 'home' && !getPass()) name = 'gate';
    if (name !== 'leader') resetLeader();
    current = name;
    screens.forEach(function (s) { $('screen-' + s).hidden = s !== name; });
    var h = $('screen-' + name).querySelector('h1, h2');
    if (h) h.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'return') setTimeout(function () { $('q').focus(); }, 80);
    if (name === 'gate') setTimeout(function () { $('passcode').focus(); }, 80);
    if (name === 'home') { pendingGroup = 0; startLive(); checkPrereg(); } else stopLive();
    if (name === 'prereg') setTimeout(function () { if (!$('form-prereg').hidden) $('pr-contact').focus(); }, 80);
  }
  document.addEventListener('click', function (e) {
    var go = e.target.closest('[data-go]');
    if (go) show(go.getAttribute('data-go'));
  });
  $('btn-new').addEventListener('click', function () { show('new'); });
  $('btn-return').addEventListener('click', function () { show('return'); });
  $('btn-done').addEventListener('click', resetAll);

  function resetAll() {
    $('form-new').reset();
    clearErrors();
    $('q').value = '';
    $('results').innerHTML = '';
    $('results').setAttribute('aria-busy', 'false');
    $('search-status').textContent = '';
    $('notfound').hidden = true;
    pendingPayload = null;
    pendingGroup = 0;
    resetUpdate();
    resetPrereg();
    // At the kiosk the next person should be able to type straight away.
    show(KIOSK && getPass() ? 'return' : 'home');
  }

  /* ---------- Populate dropdowns ---------- */
  (function init() {
    var ls = $('lifeStage');
    (CFG.LIFE_STAGES || []).forEach(function (s) {
      var o = el('option', '', s); o.value = s; ls.appendChild(o);
      var u = el('option', '', s); u.value = s; $('u-lifeStage').appendChild(u);
    });
    var dl = $('heard-list');
    (CFG.HEARD_ABOUT || []).forEach(function (s) {
      var o = document.createElement('option'); o.value = s; dl.appendChild(o);
    });
  })();

  /* ---------- Registration ---------- */
  var pendingRid = '';
  var pendingRidForce = '';

  function clearErrors() {
    document.querySelectorAll('.err').forEach(function (n) { n.textContent = ''; });
    document.querySelectorAll('.field.invalid').forEach(function (n) { n.classList.remove('invalid'); });
  }
  function fieldError(id, msg) {
    var f = $(id).closest('.field');
    f.classList.add('invalid');
    $('err-' + id).textContent = msg;
  }

  function validate(d) {
    clearErrors();
    var ok = true, first = null;
    function bad(id, msg) { fieldError(id, msg); ok = false; if (!first) first = id; }

    if (d.fullName.length < 3 || d.fullName.indexOf(' ') === -1) bad('fullName', 'Please enter your first and last name.');
    var age = Number(d.age);
    if (!d.age || !isFinite(age) || age < 1 || age > 120) bad('age', 'Enter a valid age.');
    if (!d.lifeStage) bad('lifeStage', 'Please choose one.');
    if (!d.address) bad('address', 'Please enter your address.');
    if (!/^09\d{9}$/.test(normalizePhone(d.contact))) bad('contact', 'Enter a valid mobile number, e.g. 09171234567.');
    if (!d.dgroup) bad('dg-set', 'Please choose one.');
    else if (d.dgroup === 'Yes' && d.dgroupLeader.length < 2) bad('dgroupLeader', "Please enter your DGroup leader's name.");
    else if (d.dgroup === 'No' && !d.wantsDgroup) bad('dg-join-wrap', 'Please choose one.');
    if (!d.consent) bad('consent', 'Please agree to continue.');
    if (first) {
      var t = $(first);
      if (t.tagName === 'FIELDSET') t = t.querySelector('input');
      t.focus();
    }
    return ok;
  }

  function readForm() {
    var f = $('form-new');
    var g = function (n) { return (f.elements[n].value || '').trim().replace(/\s+/g, ' '); };
    var dg = f.elements.dgroup.value || '';            // RadioNodeList.value: '' when nothing is chosen
    return {
      fullName: g('fullName'), age: g('age'), lifeStage: g('lifeStage'), address: g('address'),
      contact: g('contact'), church: g('church'), heard: g('heard'), invitedBy: g('invitedBy'),
      dgroup: dg,
      dgroupLeader: dg === 'Yes' ? g('dgroupLeader') : '',
      wantsDgroup: dg === 'No' ? (f.elements.wantsDgroup.value || '') : '',
      website: f.elements.website.value, consent: f.elements.consent.checked
    };
  }

  /* DGroup question: "Yes" asks for the leader's name, "Not yet" asks if they would like to join one. */
  function syncDgroup() {
    var v = $('form-new').elements.dgroup.value;
    $('dg-leader-wrap').hidden = v !== 'Yes';
    $('dg-join-wrap').hidden = v !== 'No';
  }
  $('form-new').addEventListener('change', function (e) { if (e.target && e.target.name === 'dgroup') syncDgroup(); });
  $('form-new').addEventListener('reset', function () { setTimeout(syncDgroup, 0); });

  $('form-new').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-submit-new');
    if (btn.disabled) return;
    var data = readForm();
    $('err-form').textContent = '';
    if (!validate(data)) return;
    if (pendingGroup) data.groupSize = pendingGroup;
    pendingPayload = data;
    pendingRid = newRid();
    pendingRidForce = '';
    submitRegistration(btn, false);
  });

  function submitRegistration(btn, forceNew) {
    setBusy(btn, true);
    // The same request id is reused on retries so the server never creates two records.
    var rid;
    if (forceNew) { pendingRidForce = pendingRidForce || newRid(); rid = pendingRidForce; } else rid = pendingRid;
    var payload = Object.assign({}, pendingPayload, { forceNew: !!forceNew, rid: rid });
    api('registerMember', payload).then(function (res) {
      if (!res.ok) {
        var target = forceNew ? $('err-dupe') : $('err-form');
        target.textContent = res.error || 'Could not save. Please try again.';
        return;
      }
      if (res.status === 'duplicate') { showDuplicates(res.matches); return; }
      showSuccess({ kind: 'new', name: res.name, memberId: res.memberId, time: res.time, date: res.date });
    }).catch(function (err) {
      if (err && err.auth) return;
      // No connection: keep the registration on this device and sync it later.
      var t = localNow();
      enqueue('registerMember', payload, payload.fullName);
      showSuccess({ kind: 'queued', registration: true, name: payload.fullName, time: t.time, date: t.date });
    }).finally(function () { setBusy(btn, false); });
  }

  /* ---------- People lists (search + duplicate review) ---------- */
  function personButton(p, label) {
    var done = !!p.checkedInToday;
    var b = el('button', 'person' + (done ? ' done' : ''));
    b.type = 'button';
    b.appendChild(el('span', 'avatar', initials(p.name)));
    var info = el('span', 'person-info');
    info.appendChild(el('span', 'person-name', p.name));
    var meta = [];
    if (p.age) meta.push('Age ' + p.age);
    if (p.lifeStage) meta.push(p.lifeStage);
    if (p.maskedContact) meta.push(p.maskedContact);
    meta.push(p.memberId);
    if (done && p.checkedInTime) meta.push('In at ' + p.checkedInTime);
    info.appendChild(el('span', 'person-meta', meta.join(' · ')));
    b.appendChild(info);
    b.appendChild(el('span', 'pill', done ? 'Checked in' : label));
    b.addEventListener('click', function () { pickPerson(p, b); });
    var li = document.createElement('li');
    li.appendChild(b);
    return li;
  }

  function pickPerson(p, btn) {
    if (p.checkedInToday) {
      var t = localNow();
      showSuccess({ kind: 'already', name: p.name, memberId: p.memberId, time: p.checkedInTime || t.time, date: t.date });
      return;
    }
    openSheet(p, btn);
  }

  function showDuplicates(matches) {
    var ul = $('dupe-results');
    ul.innerHTML = '';
    $('err-dupe').textContent = '';
    matches.forEach(function (m) { ul.appendChild(personButton(m, "That's me")); });
    show('dupe');
  }

  $('btn-not-me').addEventListener('click', function () {
    var btn = $('btn-not-me');
    if (btn.disabled || !pendingPayload) return;
    $('err-dupe').textContent = '';
    submitRegistration(btn, true);
  });

  /* ---------- Returning: search ---------- */
  function showSkeleton(ul, n) {
    ul.innerHTML = '';
    ul.setAttribute('aria-busy', 'true');
    for (var i = 0; i < n; i++) {
      var li = document.createElement('li');
      li.appendChild(el('div', 'skel'));
      ul.appendChild(li);
    }
  }
  function emptyState(ul, title, sub) {
    ul.innerHTML = '';
    var li = document.createElement('li');
    var box = el('div', 'empty');
    box.appendChild(icon('info'));
    box.appendChild(el('strong', '', title));
    if (sub) box.appendChild(el('p', 'm-0', sub));
    li.appendChild(box);
    ul.appendChild(li);
  }

  $('q').addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchSeq++;
    var q = $('q').value.trim();
    var status = $('search-status');
    $('results').innerHTML = '';
    $('results').setAttribute('aria-busy', 'false');
    $('notfound').hidden = true;
    if (q.length < 3) { status.textContent = q ? 'Keep typing…' : ''; return; }
    status.textContent = 'Searching…';
    showSkeleton($('results'), 2);
    searchTimer = setTimeout(function () { runSearch(q); }, 350);
  });
  $('q').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var open = $('results').querySelectorAll('.person:not(.done)');
    if (open.length === 1) open[0].click();
  });

  function runSearch(q) {
    var seq = ++searchSeq;
    api('searchMembers', { query: q }).then(function (res) {
      if (seq !== searchSeq) return;
      var ul = $('results');
      ul.innerHTML = '';
      ul.setAttribute('aria-busy', 'false');
      if (!res.ok) { $('search-status').textContent = res.error || 'Search failed.'; return; }
      if (!res.results.length) {
        $('search-status').textContent = 'No match found.';
        emptyState(ul, 'No one found for "' + q + '"', 'Check the spelling, or try your mobile number or Member ID.');
        $('notfound').hidden = false;
        return;
      }
      $('search-status').textContent = res.results.length + (res.results.length === 1 ? ' match. Tap to check in.' : ' matches. Tap your name to check in.');
      $('notfound').hidden = false;
      res.results.forEach(function (p) { ul.appendChild(personButton(p, 'Check in')); });
    }).catch(function (err) {
      if (seq !== searchSeq || (err && err.auth)) return;
      $('results').innerHTML = '';
      $('results').setAttribute('aria-busy', 'false');
      $('search-status').textContent = 'Connection problem. Please try again.';
      netError();
    });
  }

  /* ---------- Confirm check-in (bottom sheet) ---------- */
  function openSheet(p, opener) {
    sheetPerson = p;
    sheetOpener = opener || null;
    sheetBusy = false;
    $('sheet-avatar').textContent = initials(p.name);
    $('sheet-name').textContent = p.name;
    var meta = [];
    if (p.age) meta.push('Age ' + p.age);
    if (p.lifeStage) meta.push(p.lifeStage);
    meta.push(p.memberId);
    $('sheet-meta').textContent = meta.join(' · ');
    $('sheet-err').textContent = '';
    $('sheet-backdrop').hidden = false;
    $('confirm-sheet').hidden = false;
    setTimeout(function () { $('btn-confirm-checkin').focus(); }, 60);
  }
  function closeSheet(silent) {
    if ($('confirm-sheet').hidden) return;
    $('confirm-sheet').hidden = true;
    $('sheet-backdrop').hidden = true;
    sheetPerson = null;
    if (!silent && sheetOpener && document.body.contains(sheetOpener)) sheetOpener.focus();
    sheetOpener = null;
  }
  $('btn-cancel-checkin').addEventListener('click', function () { if (!sheetBusy) closeSheet(); });
  $('sheet-backdrop').addEventListener('click', function () { if (!sheetBusy) closeSheet(); });
  $('btn-confirm-checkin').addEventListener('click', function () {
    if (sheetPerson && !sheetBusy) doCheckIn(sheetPerson);
  });
  document.addEventListener('keydown', function (e) {
    if ($('confirm-sheet').hidden) return;
    if (e.key === 'Escape' && !sheetBusy) { e.preventDefault(); closeSheet(); return; }
    if (e.key === 'Tab') {
      var btns = [$('btn-confirm-checkin'), $('btn-cancel-checkin')].filter(function (b) { return !b.disabled; });
      if (!btns.length) { e.preventDefault(); return; }
      var i = btns.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); btns[btns.length - 1].focus(); }
      else if (!e.shiftKey && i === btns.length - 1) { e.preventDefault(); btns[0].focus(); }
      else if (i === -1) { e.preventDefault(); btns[0].focus(); }
    }
  });

  function doCheckIn(p) {
    var btn = $('btn-confirm-checkin');
    var rid = newRid();
    sheetBusy = true;
    setBusy(btn, true);
    $('btn-cancel-checkin').disabled = true;
    $('sheet-err').textContent = '';
    var ciData = { memberId: p.memberId, rid: rid };
    if (pendingGroup) ciData.groupSize = pendingGroup;     // headcount from "I pre-registered"
    api('checkIn', ciData).then(function (res) {
      if (!res.ok) { $('sheet-err').textContent = res.error || 'Check-in failed. Please try again.'; return; }
      closeSheet(true);
      showSuccess({
        kind: res.status === 'already' ? 'already' : 'back',
        name: res.name, memberId: res.memberId, time: res.time, date: res.date, undoToken: res.undoToken,
        missing: res.missing, updateToken: res.updateToken
      });
    }).catch(function (err) {
      if (err && err.auth) { closeSheet(true); return; }
      enqueue('checkIn', ciData, p.name);
      var t = localNow();
      closeSheet(true);
      showSuccess({ kind: 'queued', name: p.name, memberId: p.memberId, time: t.time, date: t.date });
    }).finally(function () {
      sheetBusy = false;
      setBusy(btn, false);
      $('btn-cancel-checkin').disabled = false;
    });
  }

  /* ---------- I pre-registered (event day only) ---------- */
  var preregEvent = null;     // { title, at } from the public rsvpInfo, cached for a minute
  var preregFound = null;     // the lookup result being shown
  var preregCount = 1;

  /** Reveals the home button only on the day of an event that took RSVPs. Quiet on any failure. */
  function checkPrereg() {
    var btn = $('btn-prereg');
    if (preregEvent && Date.now() - preregEvent.at < 60000) { applyPrereg(); return; }
    if (!getPass()) return;
    rawApi('rsvpInfo', {}).then(function (res) {
      preregEvent = { title: res && res.ok && res.arrivalDay ? res.title : '', at: Date.now() };
      applyPrereg();
    }).catch(function () { btn.hidden = true; });
  }
  function applyPrereg() {
    var btn = $('btn-prereg');
    btn.hidden = !preregEvent.title;
    if (preregEvent.title) $('prereg-sub').textContent = "I RSVP'd for " + preregEvent.title + '.';
  }
  function setPreregCount(n) {
    preregCount = Math.max(1, Math.min(40, n));
    $('pr-count').textContent = preregCount;
    $('pr-minus').disabled = preregCount <= 1;
    $('pr-plus').disabled = preregCount >= 40;
  }
  function resetPrereg() {
    preregFound = null;
    $('pr-contact').value = '';
    $('err-pr-contact').textContent = '';
    $('err-prereg').textContent = '';
    $('form-prereg').hidden = false;
    $('pr-found').hidden = true;
    $('pr-none').hidden = true;
    $('pr-contact').closest('.field').classList.remove('invalid');
  }
  $('btn-prereg').addEventListener('click', function () { resetPrereg(); show('prereg'); });
  $('pr-minus').addEventListener('click', function () { setPreregCount(preregCount - 1); });
  $('pr-plus').addEventListener('click', function () { setPreregCount(preregCount + 1); });
  $('pr-none-return').addEventListener('click', function () { resetPrereg(); show('return'); });
  $('pr-none-new').addEventListener('click', function () { resetPrereg(); show('new'); });
  $('pr-none-retry').addEventListener('click', function () { resetPrereg(); $('pr-contact').focus(); });

  $('form-prereg').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-prereg-find');
    if (btn.disabled) return;
    var phone = normalizePhone($('pr-contact').value);
    var field = $('pr-contact').closest('.field');
    $('err-pr-contact').textContent = '';
    field.classList.remove('invalid');
    if (!/^09\d{9}$/.test(phone)) {
      field.classList.add('invalid');
      $('err-pr-contact').textContent = 'Enter a valid mobile number, e.g. 09171234567.';
      $('pr-contact').focus();
      return;
    }
    setBusy(btn, true);
    api('rsvpLookup', { contact: phone }).then(function (res) {
      if (!res.ok) { field.classList.add('invalid'); $('err-pr-contact').textContent = res.error || 'Could not look that up. Please try again.'; return; }
      showPreregResult(res, phone);
    }).catch(function (err) {
      if (err && err.auth) return;
      // Offline or slow: never block the door. They can still check in the normal way.
      field.classList.add('invalid');
      $('err-pr-contact').textContent = "We couldn't reach the server. You can still use \u201CI've been here before\u201D or \u201CI'm new here\u201D from the home screen.";
    }).finally(function () { setBusy(btn, false); });
  });

  function showPreregResult(res, phone) {
    $('form-prereg').hidden = true;
    if (!res.found) {
      $('pr-found').hidden = true;
      $('pr-none').hidden = false;
      $('pr-none-title').setAttribute('tabindex', '-1');
      $('pr-none-title').focus();
      return;
    }
    preregFound = { res: res, phone: phone };
    var first = String(res.name || '').split(' ')[0];
    var parts = [res.adults + (res.adults === 1 ? ' adult' : ' adults')];
    if (res.kids) parts.push(res.kids + (res.kids === 1 ? ' kid' : ' kids'));
    $('pr-hello').textContent = 'Hi ' + first + '! Found your RSVP for ' + res.title + '.';
    $('pr-rsvp').textContent = 'You signed up ' + parts.join(' and ') + '.';
    $('err-prereg').textContent = '';
    var label = $('btn-prereg-go').querySelector('.btn-label');
    var already = !!res.arrived;
    $('pr-group').hidden = already;
    if (already) {
      $('pr-hello').textContent = "You're already counted, " + first + '.';
      $('pr-rsvp').textContent = 'No need to check in again' + (res.arrivedAt ? ' (counted at ' + res.arrivedAt + ')' : '') + '. Enjoy the day!';
      label.textContent = 'Done';
    } else if (!res.member) {
      $('pr-rsvp').textContent += " We don't have you in our records yet, so we'll take a minute to register you.";
      label.textContent = 'Continue';
    } else {
      label.textContent = 'Check me in';
    }
    setPreregCount(res.total || 1);
    $('pr-found').hidden = false;
    $('pr-hello').setAttribute('tabindex', '-1');
    $('pr-hello').focus();
  }

  $('btn-prereg-go').addEventListener('click', function () {
    var btn = $('btn-prereg-go');
    if (btn.disabled || !preregFound) return;
    var res = preregFound.res, t = localNow();
    if (res.arrived) {
      showSuccess({ kind: 'already', name: res.member ? res.member.name : res.name, memberId: res.member ? res.member.memberId : '', time: res.arrivedAt || t.time, date: t.date });
      return;
    }
    if (!res.member) {
      // New person: reuse the normal registration form. The server links the RSVP by phone number.
      pendingGroup = preregCount;
      $('form-new').reset();
      clearErrors();
      $('contact').value = preregFound.phone;
      show('new');
      setTimeout(function () { $('fullName').focus(); }, 120);
      return;
    }
    var p = res.member, rid = newRid(), payload = { memberId: p.memberId, rid: rid, groupSize: preregCount };
    setBusy(btn, true);
    $('err-prereg').textContent = '';
    api('checkIn', payload).then(function (r) {
      if (!r.ok) { $('err-prereg').textContent = r.error || 'Check-in failed. Please try again.'; return; }
      showSuccess({ kind: r.status === 'already' ? 'already' : 'back', name: r.name, memberId: r.memberId, time: r.time, date: r.date, undoToken: r.undoToken, missing: r.missing, updateToken: r.updateToken });
    }).catch(function (err) {
      if (err && err.auth) return;
      enqueue('checkIn', payload, p.name);
      showSuccess({ kind: 'queued', name: p.name, memberId: p.memberId, time: t.time, date: t.date });
    }).finally(function () { setBusy(btn, false); });
  });

  /* ---------- Passcode gate ---------- */
  $('form-gate').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-gate');
    if (btn.disabled) return;
    var code = $('passcode').value.trim();
    $('err-passcode').textContent = '';
    if (!code) { $('err-passcode').textContent = 'Please enter the passcode.'; return; }
    setPass(code);
    setBusy(btn, true);
    rawApi('verifyPasscode', {}).then(function (res) {
      if (res.ok) { $('passcode').value = ''; show('home'); flushQueue(); return; }
      setPass('');
      $('err-passcode').textContent = res.error || 'That passcode is not correct.';
    }).catch(function () {
      setPass('');
      netError();
    }).finally(function () { setBusy(btn, false); });
  });

  /* ---------- Home: live check-in strip ---------- */
  function startLive() {
    stopLive();
    refreshLive();
    liveTimer = setInterval(function () { if (!document.hidden) refreshLive(); }, 15000);
  }
  function stopLive() { clearInterval(liveTimer); liveTimer = null; }
  function refreshLive() {
    if (current !== 'home' || !getPass()) return;
    api('todayStats', {}).then(function (res) {
      if (!res || !res.ok) return;
      $('live-count').textContent = res.checkedInToday;
      var ul = $('recent-list');
      ul.innerHTML = '';
      (res.recent || []).forEach(function (r) {
        var li = el('li', '', r.name);
        if (r.time) li.appendChild(el('span', '', r.time));
        ul.appendChild(li);
      });
      $('live-strip').hidden = false;
    }).catch(function () { /* the strip is optional; stay quiet when offline */ });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshLive(); });

  /* ---------- Success screen ---------- */
  function stopUndo() {
    clearInterval(undoTimer);
    undoTimer = null;
    var b = $('btn-undo');
    b.hidden = true;
    b.disabled = false;
  }
  function startUndo(token) {
    var secs = 10;
    var b = $('btn-undo');
    b.hidden = false;
    b.disabled = false;
    b.onclick = function () {
      if (b.disabled) return;
      b.disabled = true;
      clearInterval(undoTimer);
      api('undoCheckIn', { token: token }).then(function (res) {
        if (res.ok) { toast('Check-in undone.', 'success'); resetAll(); }
        else { toast(res.error || 'Could not undo.'); stopUndo(); }
      }).catch(function (err) { b.disabled = false; netError(err); });
    };
    function tick() {
      if (secs <= 0) { stopUndo(); return; }
      $('undo-label').textContent = 'Undo check-in (' + secs + 's)';
      secs--;
    }
    tick();
    undoTimer = setInterval(tick, 1000);
  }

  function showSuccess(o) {
    doneCtx = o;
    var ci = $('done-icon'), title = $('h-done'), msg = $('done-msg');
    var first = String(o.name || '').split(' ')[0];
    var soft = o.kind === 'already' || o.kind === 'queued';
    show('done');
    ci.className = 'check-circle' + (soft ? ' info' : '');
    ci.innerHTML = '';
    ci.appendChild(icon(soft ? 'info' : 'check'));
    $('done-id').hidden = o.kind !== 'new';
    updateCtx = (o.updateToken && o.missing && o.missing.length) ? { token: o.updateToken, missing: o.missing } : null;
    $('done-update').hidden = !updateCtx;

    if (o.kind === 'new') {
      title.textContent = 'Welcome to MoveMent, ' + first + '!';
      msg.textContent = "You're registered and checked in.";
      drawPass(o);
    } else if (o.kind === 'already') {
      title.textContent = "You're already checked in, " + first + '.';
      msg.textContent = 'No need to do it again. Enjoy the day!';
    } else if (o.kind === 'queued') {
      title.textContent = 'Saved, ' + first + '.';
      msg.textContent = (o.registration ? 'Your registration' : 'Your check-in') + " is saved on this device and will sync as soon as there's a connection.";
    } else {
      title.textContent = 'Welcome back, ' + first + '!';
      msg.textContent = "You're checked in. Glad you're here.";
    }
    $('done-time').textContent = o.date + ' · ' + o.time;
    if (o.undoToken && o.kind === 'back') startUndo(o.undoToken);

    if (!soft) {
      ci.classList.remove('pop');
      void ci.offsetWidth;   // restart the animation
      ci.classList.add('pop');
      vibrate([30, 40, 30]);
    } else if (o.kind === 'queued') vibrate(20);

    var note = $('kiosk-note');
    if (KIOSK) {
      var secs = CFG.KIOSK_RESET_SECONDS || 10;
      note.hidden = false;
      var tick = function () {
        note.textContent = 'Returning to home in ' + secs + 's…';
        if (secs-- <= 0) { note.hidden = true; resetAll(); return; }
        kioskTimer = setTimeout(tick, 1000);
      };
      tick();
    } else { note.hidden = true; }
  }

  /* ---------- Complete your details (after a check-in, when the member's record has gaps) ---------- */
  var updateCtx = null;       // { token, missing[] } handed back by the check-in
  var UPD_PLAIN = ['age', 'lifeStage', 'address', 'contact'];

  function resetUpdate() {
    updateCtx = null;
    $('form-update').reset();
    $('done-update').hidden = true;
  }
  function updNeeds(k) { return !!updateCtx && updateCtx.missing.indexOf(k) >= 0; }
  /* DGroup follow-up questions: "Yes" asks for the leader, "Not yet" asks if they would like to join one. */
  function syncUpdDg() {
    var v = $('form-update').elements.dgroup.value;
    $('u-dg-leader-wrap').hidden = !(updNeeds('dgroupLeader') || (updNeeds('dgroup') && v === 'Yes'));
    $('u-dg-join-wrap').hidden = !(updNeeds('wantsDgroup') || (updNeeds('dgroup') && v === 'No'));
  }
  function openUpdate() {
    if (!updateCtx) return;
    clearErrors();
    $('err-update').textContent = '';
    $('form-update').reset();
    UPD_PLAIN.forEach(function (k) { $('u-' + k + '-wrap').hidden = !updNeeds(k); });
    $('u-dg-set').hidden = !updNeeds('dgroup');
    syncUpdDg();
    show('update');
    setTimeout(function () {
      var f = $('form-update').querySelector('.field:not([hidden]) input, .field:not([hidden]) select');
      if (f) f.focus();
    }, 120);
  }
  function readUpdate() {
    var f = $('form-update');
    var g = function (n) { return (f.elements[n].value || '').trim().replace(/\s+/g, ' '); };
    return {
      age: g('age'), lifeStage: g('lifeStage'), address: g('address'), contact: g('contact'),
      dgroup: f.elements.dgroup.value || '', dgroupLeader: g('dgroupLeader'), wantsDgroup: f.elements.wantsDgroup.value || ''
    };
  }
  /* Only the fields that are showing are checked, and all of them are needed. "Not now" skips the lot. */
  function validateUpdate(d) {
    clearErrors();
    var ok = true, first = null;
    function bad(id, msg) { fieldError(id, msg); ok = false; if (!first) first = id; }
    if (!$('u-age-wrap').hidden) {
      var a = Number(d.age);
      if (!d.age || !isFinite(a) || a < 1 || a > 120 || Math.floor(a) !== a) bad('u-age', 'Enter a valid age.');
    }
    if (!$('u-lifeStage-wrap').hidden && !d.lifeStage) bad('u-lifeStage', 'Please choose one.');
    if (!$('u-address-wrap').hidden && !d.address) bad('u-address', 'Please enter your address.');
    if (!$('u-contact-wrap').hidden && !/^09\d{9}$/.test(normalizePhone(d.contact))) bad('u-contact', 'Enter a valid mobile number, e.g. 09171234567.');
    if (!$('u-dg-set').hidden && !d.dgroup) bad('u-dg-set', 'Please choose one.');
    if (!$('u-dg-leader-wrap').hidden && d.dgroupLeader.length < 2) bad('u-dgroupLeader', "Please enter your DGroup leader's name.");
    if (!$('u-dg-join-wrap').hidden && !d.wantsDgroup) bad('u-dg-join-wrap', 'Please choose one.');
    if (first) {
      var t = $(first);
      if (t.tagName === 'FIELDSET') t = t.querySelector('input');
      t.focus();
    }
    return ok;
  }
  $('btn-upd-open').addEventListener('click', openUpdate);
  $('btn-upd-skip').addEventListener('click', resetAll);
  $('form-update').addEventListener('change', function (e) { if (e.target && e.target.name === 'dgroup') syncUpdDg(); });
  $('form-update').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-upd-save');
    if (btn.disabled || !updateCtx) return;
    var d = readUpdate();
    $('err-update').textContent = '';
    if (!validateUpdate(d)) return;
    var payload = { token: updateCtx.token };
    UPD_PLAIN.forEach(function (k) { if (!$('u-' + k + '-wrap').hidden) payload[k] = d[k]; });
    if (!$('u-dg-set').hidden) payload.dgroup = d.dgroup;
    if (!$('u-dg-leader-wrap').hidden) payload.dgroupLeader = d.dgroupLeader;
    if (!$('u-dg-join-wrap').hidden) payload.wantsDgroup = d.wantsDgroup;
    setBusy(btn, true);
    api('updateMember', payload).then(function (res) {
      if (!res.ok) { $('err-update').textContent = res.error || 'Could not save. Please try again.'; return; }
      toast('Thank you! Your details are saved.', 'success');
      resetAll();
    }).catch(function (err) {
      if (err && err.auth) return;
      $('err-update').textContent = "We couldn't reach the server. Please try again, or tap Not now.";
    }).finally(function () { setBusy(btn, false); });
  });

  /* ---------- MoveMent Pass (QR + save + share) ---------- */
  function drawQr(canvas, text, size) {
    var m = QR.matrix(text);
    var quiet = 4, n = m.length + quiet * 2;
    var cell = Math.max(1, Math.floor(size / n));
    canvas.width = canvas.height = cell * n;
    var g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#000000';
    for (var r = 0; r < m.length; r++) {
      for (var c = 0; c < m.length; c++) {
        if (m[r][c]) g.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
      }
    }
  }
  function canShareFiles() {
    try {
      return !!(navigator.share && navigator.canShare && typeof File === 'function' &&
        navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] }));
    } catch (e) { return false; }
  }
  function drawPass(o) {
    $('pass-name').textContent = o.name;
    $('done-id-value').textContent = o.memberId;
    $('pass-date').textContent = o.date;
    try { drawQr($('pass-qr'), o.memberId, 168); } catch (e) { /* the ID text is still shown */ }
    $('btn-pass-share').hidden = !canShareFiles();
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function renderPassCanvas(o) {
    var W = 840, H = 480;
    var font = 'Montserrat, "Segoe UI", Arial, sans-serif';
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d');
    g.save();
    roundRect(g, 0, 0, W, H, 28);
    g.clip();
    g.fillStyle = '#14181c'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#0c0e11'; g.fillRect(0, 0, W, 84);
    g.fillStyle = '#17a8bd'; g.fillRect(0, 84, W, 5);
    g.textBaseline = 'middle';
    g.font = '700 26px ' + font;
    g.fillStyle = '#ffffff';
    g.fillText('CCF KAWIT ', 40, 44);
    var w1 = g.measureText('CCF KAWIT ').width;
    g.fillStyle = '#17a8bd';
    g.fillText('MOVEMENT', 40 + w1, 44);
    g.font = '800 18px ' + font;
    var tag = 'MEMBER PASS', tw = g.measureText(tag).width + 28;
    g.fillStyle = '#17a8bd';
    roundRect(g, W - 40 - tw, 26, tw, 36, 8); g.fill();
    g.fillStyle = '#000000';
    g.fillText(tag, W - 40 - tw + 14, 45);
    // QR
    g.fillStyle = '#ffffff';
    roundRect(g, 40, 125, 260, 260, 16); g.fill();
    var qc = document.createElement('canvas');
    drawQr(qc, o.memberId, 240);
    g.imageSmoothingEnabled = false;
    g.drawImage(qc, 50, 135, 240, 240);
    // Text
    function fit(text, maxW, size, weight) {
      while (size > 18) { g.font = weight + ' ' + size + 'px ' + font; if (g.measureText(text).width <= maxW) break; size -= 2; }
      g.font = weight + ' ' + size + 'px ' + font;
    }
    g.fillStyle = '#17a8bd';
    g.font = '700 20px ' + font;
    g.fillText('NAME', 340, 170);
    g.fillStyle = '#ffffff';
    fit(o.name, 460, 42, '800');
    g.fillText(o.name, 340, 214);
    g.fillStyle = '#17a8bd';
    g.font = '700 20px ' + font;
    g.fillText('MEMBER ID', 340, 283);
    g.fillStyle = '#ffffff';
    fit(o.memberId, 460, 62, '800');
    g.fillText(o.memberId, 340, 336);
    // Footer
    g.fillStyle = '#222222'; g.fillRect(0, 420, W, 1);
    g.fillStyle = '#aeb9c0';
    g.font = '600 20px ' + font;
    g.textAlign = 'left'; g.fillText(o.date, 40, 452);
    g.textAlign = 'right'; g.fillText('Moving men to Christ', W - 40, 452);
    g.restore();
    return c;
  }
  function passBlob(cb) {
    if (!doneCtx || doneCtx.kind !== 'new') return;
    var c = renderPassCanvas(doneCtx);
    c.toBlob(function (b) { if (b) cb(b); else toast('Could not create the image. Try a screenshot instead.'); }, 'image/png');
  }
  $('btn-pass-save').addEventListener('click', function () {
    passBlob(function (blob) {
      download(blob, 'MoveMent-Pass-' + doneCtx.memberId + '.png');
      toast('Pass saved to your device.', 'success');
    });
  });
  $('btn-pass-share').addEventListener('click', function () {
    passBlob(function (blob) {
      var name = 'MoveMent-Pass-' + doneCtx.memberId + '.png';
      var file = new File([blob], name, { type: 'image/png' });
      navigator.share({ files: [file], title: 'MoveMent Pass', text: 'My MoveMent Member ID: ' + doneCtx.memberId }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        download(blob, name);
        toast('Sharing is not available here, so the pass was saved instead.', 'info');
      });
    });
  });

  /* ---------- Leader Hub: live attendance sheet ---------- */
  var roster = { members: [], history: [], date: '', loaded: false };
  var rosterFilter = 'all';
  var rosterQuery = '';
  var rosterTimer = null;
  var rosterBusy = false;
  var rosterIdle = 0;        // consecutive polls that returned no change
  var rosterSig = '';
  var rowBusy = {};          // member id -> true while a row action is running
  var currentTab = 'overview';
  var ROSTER_TITLES = {
    all: 'REGISTERED MEMBERS',
    present: 'CHECKED IN TODAY',
    absent: 'NOT YET CHECKED IN',
    first: 'FIRST-TIMERS',
    dgroup: 'WANTS TO JOIN A DGROUP',
    followup: 'NEEDS FOLLOW-UP'
  };

  /** Fast while things are changing, slower when idle, and never while the tab is hidden. */
  function rosterPollMs() {
    var base = currentTab === 'attendance' ? 6000 : 15000;
    return rosterIdle >= 5 ? 30000 : base;
  }
  function stopRosterPolling() {
    clearTimeout(rosterTimer);
    rosterTimer = null;
  }
  function scheduleRosterPoll() {
    clearTimeout(rosterTimer);
    rosterTimer = null;
    if (!leaderPin || document.hidden || (currentTab !== 'attendance' && currentTab !== 'overview')) return;
    rosterTimer = setTimeout(function () { fetchRoster(true); }, rosterPollMs());
  }
  function setLive(state, text) {
    $('roster-live').setAttribute('data-state', state);
    $('roster-live-txt').textContent = text;
  }

  function fetchRoster(silent) {
    if (!leaderPin || rosterBusy) return Promise.resolve();
    if (silent && document.hidden) return Promise.resolve();
    rosterBusy = true;
    if (!silent) setLive('loading', 'Refreshing…');
    return rawApi('leaderGetRoster', { pin: leaderPin }).then(function (res) {
      if (!res.ok) {
        if (res.code === 'PIN' || res.code === 'LOCKED') { resetLeader(); return; }
        setLive('error', res.error || 'Could not load. Retrying…');
        return;
      }
      applyRoster(res);
      setLive('live', 'Live · updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' }));
    }).catch(function () {
      setLive('error', 'Offline · retrying…');
    }).then(function () {
      rosterBusy = false;
      scheduleRosterPoll();
    });
  }

  function applyRoster(res) {
    var prev = {};
    roster.members.forEach(function (m) { if (m.checkedIn) prev[m.id] = true; });
    var fresh = {};
    var list = (res.members || []).slice().sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' });
    });
    if (roster.loaded) list.forEach(function (m) { if (m.checkedIn && !prev[m.id]) fresh[m.id] = true; });
    var sig = list.length + ':' + list.filter(function (m) { return m.checkedIn; }).length + ':' + list.map(function (m) { return m.id + (m.checkedIn ? m.time : ''); }).join('|').length;
    rosterIdle = sig === rosterSig ? rosterIdle + 1 : 0;
    rosterSig = sig;
    roster.members = list;
    roster.history = res.history || [];
    roster.date = res.date || roster.date;
    roster.loaded = true;

    renderDashboard(res.stats);
    renderRoster(fresh);
    renderTrend();
  }

  function rosterMatches(m) {
    if (rosterFilter === 'present' && !m.checkedIn) return false;
    if (rosterFilter === 'absent' && m.checkedIn) return false;
    if (rosterFilter === 'first' && !m.first) return false;
    if (rosterFilter === 'dgroup' && !m.wantsDgroup) return false;
    if (rosterFilter === 'followup' && !m.followUp) return false;
    if (rosterQuery) {
      var hay = fold(m.name + ' ' + m.id);
      return queryTokens().every(function (t) { return hay.indexOf(t) !== -1; });
    }
    return true;
  }

  /** Lower-case and strip accents, so "jose" finds "José" and "ma" finds "Ma. Cristina". */
  function fold(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function queryTokens(q) { return fold(q == null ? rosterQuery : q).split(/\s+/).filter(Boolean); }

  /** Name cell content with every matching piece wrapped in <mark>. Built from text nodes, never innerHTML. */
  function highlightInto(node, text, q) {
    var toks = queryTokens(q);
    if (!toks.length) { node.appendChild(document.createTextNode(text)); return; }
    var folded = fold(text);
    // NFD folding can change length for some characters; only highlight when positions line up.
    if (folded.length !== text.length) { node.appendChild(document.createTextNode(text)); return; }
    var mask = new Array(text.length);
    toks.forEach(function (t) {
      var at = folded.indexOf(t);
      while (at !== -1) {
        for (var k = at; k < at + t.length; k++) mask[k] = true;
        at = folded.indexOf(t, at + t.length);
      }
    });
    var i = 0;
    while (i < text.length) {
      var j = i;
      while (j < text.length && !!mask[j] === !!mask[i]) j++;
      var chunk = text.slice(i, j);
      if (mask[i]) { var mk = document.createElement('mark'); mk.className = 'hit'; mk.textContent = chunk; node.appendChild(mk); }
      else node.appendChild(document.createTextNode(chunk));
      i = j;
    }
  }

  function renderRoster(fresh) {
    fresh = fresh || {};
    var all = roster.members;
    var present = all.filter(function (m) { return m.checkedIn; }).length;
    $('chip-all').textContent = all.length;
    $('chip-present').textContent = present;
    $('chip-absent').textContent = all.length - present;
    $('chip-first').textContent = all.filter(function (m) { return m.first; }).length;
    $('chip-dgroup').textContent = all.filter(function (m) { return m.wantsDgroup; }).length;
    $('chip-followup').textContent = all.filter(function (m) { return m.followUp; }).length;
    document.querySelectorAll('.chip').forEach(function (c) {
      var on = c.getAttribute('data-filter') === rosterFilter;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    var rows = all.filter(rosterMatches);
    $('ro-title').textContent = ROSTER_TITLES[rosterFilter];
    $('ro-date').textContent = roster.date || '—';
    var summary = rows.length + (rows.length === 1 ? ' person' : ' people') + ' listed · ' + present + ' of ' + all.length + ' checked in';
    if (rosterQuery) summary += ' · filtered by "' + rosterQuery + '"';
    $('ro-summary').textContent = summary;
    var inView = all.filter(function (m) {
      return rosterFilter === 'all' || (rosterFilter === 'present' && m.checkedIn) || (rosterFilter === 'absent' && !m.checkedIn) ||
        (rosterFilter === 'first' && m.first) || (rosterFilter === 'dgroup' && m.wantsDgroup) || (rosterFilter === 'followup' && m.followUp);
    }).length;
    $('roster-count').textContent = rosterQuery ? rows.length + ' of ' + inView + (inView === 1 ? ' person' : ' people') + ' match' : '';
    $('roster-clear').hidden = !rosterQuery;

    var tbody = $('roster-tbody');
    tbody.innerHTML = '';
    if (!rows.length) {
      var tr0 = document.createElement('tr');
      var td0;
      if (!roster.loaded) {
        td0 = document.createElement('td');
        td0.appendChild(el('div', 'skel row'));
      } else {
        td0 = el('td', 'roster-empty', rosterQuery ? 'No one matches "' + rosterQuery + '".' : 'No one in this view yet.');
      }
      td0.colSpan = 10;
      tr0.appendChild(td0);
      tbody.appendChild(tr0);
      return;
    }
    rows.forEach(function (m, i) {
      var tr = document.createElement('tr');
      if (m.checkedIn) tr.className = 'is-present';
      if (fresh[m.id]) tr.className += ' flash';
      tr.appendChild(el('td', 'c-no', String(i + 1)));
      var tdId = el('td', 'c-id');
      highlightInto(tdId, m.id);
      tr.appendChild(tdId);
      var tdName = el('td', 'c-name');
      highlightInto(tdName, m.name);
      if (m.first) tdName.appendChild(el('span', 'tag-first', 'NEW'));
      if (m.wantsDgroup) tdName.appendChild(el('span', 'tag-dg', 'DGROUP'));
      if (m.missed >= 3 && m.visits > 0) tdName.appendChild(el('span', 'tag-flag', 'Missed ' + m.missed));
      tr.appendChild(tdName);
      tr.appendChild(el('td', 'c-age', m.age ? String(m.age) : ''));
      tr.appendChild(el('td', 'col-opt', m.lifeStage || ''));
      tr.appendChild(el('td', 'col-opt', m.contact || ''));
      tr.appendChild(el('td', 'col-opt c-visits', String(m.visits != null ? m.visits : '')));
      tr.appendChild(el('td', 'c-time', m.checkedIn ? (m.time || '✓') : ''));
      tr.appendChild(el('td', 'c-mark', m.checkedIn ? '✔' : '☐'));
      var tdAct = el('td', 'c-act no-print');
      var btn = el('button', 'row-btn' + (m.checkedIn ? ' undo' : ''), m.checkedIn ? 'Undo' : 'Check in');
      btn.type = 'button';
      btn.disabled = !!rowBusy[m.id];
      btn.setAttribute('aria-label', (m.checkedIn ? 'Undo check-in for ' : 'Check in ') + m.name);
      btn.addEventListener('click', function () { rowAction(m, btn); });
      tdAct.appendChild(btn);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }

  function rowAction(m, btn) {
    if (!leaderPin || rowBusy[m.id]) return;
    var undo = m.checkedIn;
    rowBusy[m.id] = true;
    btn.disabled = true;
    rawApi(undo ? 'leaderUndoCheckIn' : 'leaderCheckIn', { pin: leaderPin, memberId: m.id }).then(function (res) {
      if (!res.ok) {
        if (res.code === 'PIN' || res.code === 'LOCKED') { resetLeader(); return; }
        toast(res.error || 'That did not work. Please try again.');
        return;
      }
      toast(m.name + (undo ? ': check-in undone.' : ' checked in.'), 'success', undo ? {} : {
        action: { label: 'Undo', fn: function () { rowAction({ id: m.id, name: m.name, checkedIn: true }, document.createElement('button')); } }
      });
      rosterIdle = 0;
    }).catch(function () { netError(); }).then(function () {
      delete rowBusy[m.id];
      return fetchRoster(true);
    });
  }

  /* ---------- Leader Hub: dashboard summary ---------- */
  function setText(id, v) { $(id).textContent = v; }
  function renderDashboard(stats) {
    stats = stats || {};
    var members = roster.members || [];
    var total = stats.totalMembers != null ? stats.totalMembers : members.length;
    var today = stats.checkedInToday != null ? stats.checkedInToday : members.filter(function (m) { return m.checkedIn; }).length;
    var firsts = stats.firstTimers != null ? stats.firstTimers : members.filter(function (m) { return m.first; }).length;
    setText('stat-total', total);
    setText('stat-total-inline', total);
    setText('stat-today', today);
    setText('stat-first', firsts);
    setText('stat-follow', roster.loaded ? members.filter(function (m) { return m.followUp; }).length : '—');

    var pct = total ? Math.round(today / total * 100) : 0;
    $('ring-fg').style.strokeDashoffset = String(100 - Math.min(100, pct));
    setText('ring-txt', pct + '%');
    $('dash-ring').setAttribute('aria-label', pct + ' percent of registered members are here');

    var past = (roster.history || []).filter(function (d) { return d.date !== 'TODAY' && !isTodayLabel(d.date); });
    var last = past.length ? past[past.length - 1] : null;
    var delta = $('dash-delta');
    delta.removeAttribute('data-trend');
    if (!roster.loaded) { delta.textContent = 'Loading attendance…'; }
    else if (!last || !last.count) { delta.textContent = today ? today + ' here so far. No earlier event to compare with.' : 'Waiting for the first check-in.'; }
    else if (!today) { delta.textContent = 'No check-ins yet. Last event (' + shortDate(last.date) + '): ' + last.count + '.'; }
    else {
      var diff = today - last.count;
      var pctDiff = Math.round(Math.abs(diff) / last.count * 100);
      if (diff === 0) delta.textContent = 'Same as the last event (' + shortDate(last.date) + ': ' + last.count + ').';
      else {
        delta.setAttribute('data-trend', diff > 0 ? 'up' : 'down');
        delta.textContent = (diff > 0 ? 'Up ' : 'Down ') + Math.abs(diff) + ' (' + pctDiff + '%) vs the last event (' + shortDate(last.date) + ': ' + last.count + ').';
      }
    }
  }

  /* ---------- Leader Hub: trend chart (inline SVG) ---------- */
  function renderTrend() {
    var host = $('trend-chart');
    var chip = $('trend-chip');
    host.innerHTML = '';
    chip.hidden = true;
    var data = (roster.history || []).slice(-8);
    if (!data.length || data.every(function (d) { return !d.count; })) {
      $('trend-note').textContent = 'No past attendance recorded yet. Bars appear once there are event dates in the sheet.';
      return;
    }
    var W = 340, H = 190, padT = 22, padB = 26, gap = 9;
    var max = Math.max.apply(null, data.map(function (d) { return d.count; })) || 1;
    var plotH = H - padT - padB;
    var bw = (W - gap * (data.length + 1)) / data.length;
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    function mk(tag, attrs, text) {
      var n = document.createElementNS(SVGNS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text != null) n.textContent = text;
      svg.appendChild(n);
      return n;
    }
    // light gridlines at 50% and 100% of the tallest bar
    [0.5, 1].forEach(function (f) {
      var y = H - padB - plotH * f;
      mk('line', { x1: 0, x2: W, y1: y, y2: y, 'class': 'grid' });
    });
    mk('line', { x1: 0, x2: W, y1: H - padB, y2: H - padB });

    var past = data.filter(function (d) { return d.date !== 'TODAY' && !isTodayLabel(d.date); });
    var avg = past.length ? past.reduce(function (s, d) { return s + d.count; }, 0) / past.length : 0;
    if (avg) {
      var ay = H - padB - (avg / max) * plotH;
      mk('line', { x1: 0, x2: W, y1: ay, y2: ay, 'class': 'avg' });
      mk('text', { x: W - 2, y: ay - 4, 'text-anchor': 'end', 'class': 'avg-lbl' }, 'avg ' + Math.round(avg));
    }
    data.forEach(function (d, i) {
      var h = Math.max(3, (d.count / max) * plotH);
      var x = gap + i * (bw + gap);
      var isToday = d.date === 'TODAY' || isTodayLabel(d.date);
      mk('rect', { x: x, y: H - padB - h, width: bw, height: h, rx: 4, 'class': 'bar' + (isToday ? ' today' : '') });
      mk('text', { x: x + bw / 2, y: H - padB - h - 5, 'text-anchor': 'middle', 'class': 'val' }, String(d.count));
      mk('text', { x: x + bw / 2, y: H - 9, 'text-anchor': 'middle' }, shortDate(d.date));
    });
    host.appendChild(svg);
    var best = data.reduce(function (a, b) { return b.count > a.count ? b : a; });
    host.setAttribute('aria-label', 'Attendance for the last ' + data.length + ' events: ' + data.map(function (d) { return shortDate(d.date) + ' ' + d.count; }).join(', '));
    $('trend-note').textContent = 'Best: ' + best.count + ' on ' + shortDate(best.date) + (past.length ? ' · Average of past events: ' + Math.round(avg) : '');
    var prev = past.length ? past[past.length - 1] : null;
    var cur = data[data.length - 1];
    if (prev && prev.count && (cur.date === 'TODAY' || isTodayLabel(cur.date))) {
      var d = cur.count - prev.count;
      chip.hidden = false;
      chip.setAttribute('data-trend', d > 0 ? 'up' : d < 0 ? 'down' : 'flat');
      chip.textContent = (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d) + ' vs last';
    }
  }
  function isTodayLabel(label) {
    var d = new Date();
    return String(label).toUpperCase().indexOf(('0' + d.getDate()).slice(-2) + '-' + MONTHS[d.getMonth()].toUpperCase()) === 0;
  }
  function shortDate(s) {
    if (s === 'TODAY') return 'Today';
    var m = String(s).match(/^(\d{1,2})-([A-Za-z]{3})/);
    return m ? m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase() + ' ' + parseInt(m[1], 10) : String(s);
  }

  /* ---------- Leader Hub: CSV export of the current view ---------- */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;   // stop spreadsheet formula injection
    return '"' + s.replace(/"/g, '""') + '"';
  }
  $('btn-export-csv').addEventListener('click', function () {
    var rows = roster.members.filter(rosterMatches);
    if (!rows.length) { toast('Nothing to export in this view.', 'warn'); return; }
    var head = ['Member ID', 'Name', 'Age', 'Life Stage', 'Contact', 'Visits', 'Missed in a row', 'Checked in', 'Time In', 'First-timer', 'Follow-up'];
    var lines = [head.map(csvCell).join(',')];
    rows.forEach(function (m) {
      lines.push([m.id, m.name, m.age, m.lifeStage, m.contact, m.visits, m.missed, m.checkedIn ? 'Yes' : 'No', m.time, m.first ? 'Yes' : 'No', m.followUp ? 'Yes' : 'No'].map(csvCell).join(','));
    });
    var stamp = new Date().toISOString().slice(0, 10);
    download(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'movement-attendance-' + rosterFilter + '-' + stamp + '.csv');
    toast('Exported ' + rows.length + (rows.length === 1 ? ' person.' : ' people.'), 'success');
  });

  function openRoster(filter) {
    rosterFilter = filter || 'all';
    rosterQuery = '';
    $('roster-q').value = '';
    switchLeaderTab('attendance');
  }
  document.addEventListener('click', function (e) {
    var card = e.target.closest('[data-roster]');
    if (card) { openRoster(card.getAttribute('data-roster')); return; }
    var chip = e.target.closest('.chip');
    if (chip) { rosterFilter = chip.getAttribute('data-filter'); renderRoster(); }
  });
  $('roster-q').addEventListener('input', function () {
    rosterQuery = $('roster-q').value.trim();
    renderRoster();
  });
  function clearRosterSearch() {
    $('roster-q').value = '';
    rosterQuery = '';
    renderRoster();
    $('roster-q').focus();
  }
  $('roster-clear').addEventListener('click', clearRosterSearch);
  $('roster-q').addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('roster-q').value) { e.preventDefault(); clearRosterSearch(); }
  });
  // "/" jumps to the search box while the Attendance tab is open (unless you are already typing somewhere).
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!leaderPin || currentTab !== 'attendance') return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    e.preventDefault();
    $('roster-q').focus();
    $('roster-q').select();
  });
  $('btn-roster-refresh').addEventListener('click', function () { rosterIdle = 0; fetchRoster(false); });
  $('btn-print-roster').addEventListener('click', function () { window.print(); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && leaderPin && (currentTab === 'attendance' || currentTab === 'overview')) { rosterIdle = 0; fetchRoster(true); }
  });

  /* Bridge for the separate leader modules (rsvp-hub.js ...). Additive: nothing here changes existing behaviour. */
  var LEADER_TABS = ['overview', 'attendance', 'rsvp', 'wheel', 'program', 'rundown'];
  var hub = window.CCFHub = {
    onTab: {},        // tabId -> function called when that tab opens
    onReset: [],      // functions called when the leader screen locks
    onLogin: [],      // functions called once the leader panel is unlocked
    api: function (action, data) {
      return rawApi(action, Object.assign({ pin: leaderPin }, data || {})).then(function (res) {
        if (!res.ok && (res.code === 'PIN' || res.code === 'LOCKED')) resetLeader();
        return res;
      });
    },
    hasPin: function () { return !!leaderPin; },
    tab: function () { return currentTab; },
    goTab: function (t) { switchLeaderTab(t); },
    roster: function () { return roster; },
    el: el, icon: icon, toast: toast, fold: fold, highlightInto: highlightInto, csvCell: csvCell, download: download,
    setBusy: setBusy, netError: netError, copyText: copyText, lsGet: lsGet, lsSet: lsSet, newRid: newRid,
    normalizePhone: normalizePhone
  };

  function switchLeaderTab(tabId) {
    var tabs = LEADER_TABS;
    currentTab = tabId;
    tabs.forEach(function (t) {
      var btn = $('ltab-' + t);
      var view = $('lview-' + t);
      var active = t === tabId;
      if (btn) {
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active && btn.scrollIntoView) btn.scrollIntoView({ inline: 'nearest', block: 'nearest' });   // keep the tab visible when the bar scrolls
      }
      if (view) view.hidden = !active;
    });
    if (tabId === 'rundown') renderRundown();
    if (hub.onTab[tabId]) hub.onTab[tabId]();
    rosterIdle = 0;
    if (tabId === 'attendance') { renderRoster(); setLive('loading', 'Connecting…'); fetchRoster(true); }
    else if (tabId === 'overview' && leaderPin) fetchRoster(true);
    else stopRosterPolling();
  }
  LEADER_TABS.forEach(function (t) {
    var b = $('ltab-' + t);
    if (b) b.addEventListener('click', function () { switchLeaderTab(t); });
  });
  $('btn-view-rundown-quick').addEventListener('click', function () { switchLeaderTab('rundown'); });

  function resetLeader() {
    leaderPin = '';
    stopRosterPolling();
    roster = { members: [], history: [], date: '', loaded: false };
    rosterFilter = 'all'; rosterQuery = ''; rosterSig = ''; rosterIdle = 0; rowBusy = {};
    $('roster-q').value = '';
    $('roster-count').textContent = '';
    $('roster-clear').hidden = true;
    $('roster-tbody').innerHTML = '';
    $('trend-chart').innerHTML = '';
    $('trend-note').textContent = 'Loading…';
    $('leader-panel').hidden = true;
    $('form-pin').hidden = false;
    ['pin', 'newPass', 'newPin', 'newPin2'].forEach(function (id) { var e = $(id); if (e) e.value = ''; });
    ['err-pin', 'err-newPass', 'err-newPin', 'pass-msg', 'pin-msg', 'prog-save-msg'].forEach(function (id) { var e = $(id); if (e) e.textContent = ''; });
    $('pass-value').textContent = '------';
    $('pass-updated').textContent = '';
    hub.onReset.forEach(function (fn) { try { fn(); } catch (e) { /* a module must not break locking */ } });
    var d = $('form-newpin').closest('details');
    if (d) d.open = false;
    switchLeaderTab('overview');
  }

  /* ---------- Leader Hub: programme builder ---------- */
  var PROG_FIELDS = [
    'progType',
    'eventDate', 'venue', 'topic', 'host1', 'host2', 'icSpeaker',
    'icWorship', 'icPraiseWorship', 'singer1', 'singer2', 'singer3', 'singer4', 'singer5',
    'bandDrums', 'bandBass', 'bandGuitar', 'bandKeys', 'bandAux',
    'icProduction', 'prodMedia', 'prodMixer', 'prodLights',
    'icHuddle', 'mbrHuddle', 'icLogistics', 'mbrLogistics',
    'icRegistration', 'mbrRegistration', 'icUshering', 'mbrUshering',
    'icPreFellowship', 'mbrPreFellowship1', 'mbrPreFellowship2',
    'icIceBreaker', 'mbrIceBreaker1', 'mbrIceBreaker2', 'icFood', 'mbrFood',
    'icOpeningPrayer', 'mbrOpeningPrayer', 'icBreakout', 'icPostFellowship'
  ];

  var TEMPLATE_DEFAULTS = {
    progType: '',
    eventDate: 'August 29, 2026',
    venue: 'CCF Kawit Worship Hall',
    topic: 'Walking in Faith / Men of Honor',
    host1: 'Bro. Juan Dela Cruz',
    host2: 'Bro. Pedro Santos',
    icSpeaker: 'Pastor Bro. Mike Reyes',
    icWorship: 'Bro. Isagani Castillo',
    icPraiseWorship: 'Team: EXALT MOVEMENT',
    singer1: 'Bro. Ariel', singer2: 'Bro. Paolo', singer3: 'Bro. Christian', singer4: 'Bro. Joshua', singer5: 'Bro. Caleb',
    bandDrums: 'Bro. Mark', bandBass: 'Bro. Timothy', bandGuitar: 'Bro. David', bandKeys: 'Bro. Luke', bandAux: 'Bro. Samuel',
    icProduction: 'Bro. Juan Dela Cruz', prodMedia: 'Bro. Jonathan', prodMixer: 'Bro. Andrew', prodLights: 'Bro. Matthew',
    icHuddle: 'Bro. Isagani Castillo', mbrHuddle: 'Core Team Volunteers',
    icLogistics: 'Bro. Victor', mbrLogistics: 'Logistics Team',
    icRegistration: 'Bro. Benj Manalili', mbrRegistration: 'Bro. Carlo & Bro. Kevin',
    icUshering: 'Bro. Ramon', mbrUshering: 'Bro. Dennis & Bro. Leo',
    icPreFellowship: 'Bro. Nathaniel', mbrPreFellowship1: 'Bro. Joel', mbrPreFellowship2: 'Bro. Ruben',
    icIceBreaker: 'Bro. Paulo', mbrIceBreaker1: 'Bro. Bryan', mbrIceBreaker2: 'Bro. Chris',
    icFood: 'Bro. Elmer', mbrFood: 'Bro. Ramil',
    icOpeningPrayer: 'Bro. Daniel', mbrOpeningPrayer: 'Bro. Ryan',
    icBreakout: 'CORE TEAM', icPostFellowship: 'Bro. Isagani Castillo'
  };

  /* Custom programme: the leader sets every row (time, activity, person in charge, members / details).
     Limits mirror Code.gs. The whole programme is saved as one Apps Script property, which holds about 9 KB. */
  var CU_MAX = 40;
  var CU_LIMITS = { t: 40, a: 160, i: 120, d: 200 };
  var PROG_BYTES = 9000;
  var customRows = [];

  function cleanCustom(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.slice(0, CU_MAX).map(function (r) {
      r = r || {};
      var o = {};
      Object.keys(CU_LIMITS).forEach(function (k) {
        o[k] = String(r[k] == null ? '' : r[k]).replace(/\s+/g, ' ').trim().slice(0, CU_LIMITS[k]);
      });
      return o;
    });
  }
  function byteLen(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  function readProgramForm() {
    var p = {};
    PROG_FIELDS.forEach(function (f) {
      var n = $('p_' + f);
      p[f] = n ? n.value.trim() : '';
    });
    p.customRows = cleanCustom(customRows);
    return p;
  }
  function fillProgramForm(data) {
    if (!data) return;
    PROG_FIELDS.forEach(function (f) {
      var n = $('p_' + f);
      if (n) n.value = data[f] || '';
    });
    customRows = cleanCustom(data.customRows);
    applyProgType();
    renderCustomEditor();
    renderRundown();
  }
  /* Show only the fields that belong to the chosen programme type. */
  function applyProgType() {
    var type = $('p_progType').value;
    var xmas = type === 'christmas', custom = type === 'custom';
    Array.prototype.forEach.call(document.querySelectorAll('#form-program .prog-xmas'), function (n) { n.hidden = !xmas; });
    Array.prototype.forEach.call(document.querySelectorAll('#form-program .prog-custom'), function (n) { n.hidden = !custom; });
    Array.prototype.forEach.call(document.querySelectorAll('#form-program .prog-std'), function (n) { n.hidden = xmas || custom; });
    if (custom && !$('cu-rows').firstChild) renderCustomEditor();   // first time on this type: show the empty-state hint
  }

  /* Draft autosave: keeps unsaved programme edits in this browser. */
  var DRAFT_KEY = 'ccf_prog_draft_v1';
  var dirty = false;
  var draftTimer = null;
  function setDraftState(text, saved) {
    var n = $('prog-draft-state');
    n.textContent = text;
    n.classList.toggle('saved', !!saved);
  }
  function markDirty() {
    dirty = true;
    setDraftState('Unsaved changes. Draft kept on this device.', false);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () { lsSet(DRAFT_KEY, readProgramForm()); }, 600);
  }
  function clearDraft() {
    clearTimeout(draftTimer);
    dirty = false;
    lsDel(DRAFT_KEY);
    setDraftState('', true);
  }
  window.addEventListener('beforeunload', function (e) {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  /* The one schedule used by the table, and by the text rundown below. */
  function buildSchedule(p) {
    var singers = [p.singer1, p.singer2, p.singer3, p.singer4, p.singer5].filter(Boolean).join(' · ');
    var band = [];
    if (p.bandDrums) band.push('Drums – ' + p.bandDrums);
    if (p.bandBass) band.push('Bass – ' + p.bandBass);
    if (p.bandGuitar) band.push('Guitar – ' + p.bandGuitar);
    if (p.bandKeys) band.push('Keys – ' + p.bandKeys);
    if (p.bandAux) band.push('Aux – ' + p.bandAux);
    var prod = [];
    if (p.prodMedia) prod.push('Media: ' + p.prodMedia);
    if (p.prodMixer) prod.push('Mixer: ' + p.prodMixer);
    if (p.prodLights) prod.push('Lights: ' + p.prodLights);
    var pre = [];
    if (p.mbrPreFellowship1) pre.push('1. ' + p.mbrPreFellowship1);
    if (p.mbrPreFellowship2) pre.push('2. ' + p.mbrPreFellowship2);
    var ice = [];
    if (p.mbrIceBreaker1) ice.push('1. ' + p.mbrIceBreaker1);
    if (p.mbrIceBreaker2) ice.push('2. ' + p.mbrIceBreaker2);
    var worshipLead = p.icPraiseWorship || p.icWorship || 'EXALT MOVEMENT';
    var hostStr = (p.host1 || 'HOSTS') + (p.host2 ? ' / ' + p.host2 : '');
    if (p.progType === 'christmas') return christmasSchedule(p);
    if (p.progType === 'custom') return customSchedule(p);
    var rows = [
      { time: "7:00 – 8:00 AM\n(60 min)", act: "Volunteer's Huddle & Devotion\n(Dawn Watch / Morning Prayer)", ic: p.icHuddle, details: p.mbrHuddle },
      { time: "8:00 – 8:30 AM\n(30 min)", act: "Live Production Setup\n(Media · Mixer · Lights)", ic: p.icProduction, details: prod.join('\n') },
      { time: "8:00 – 8:30 AM", act: "Worship Team Practice\n(EXALT MOVEMENT)", ic: p.icWorship, details: (singers ? "Singers: " + singers + "\n" : "") + (band.length ? "Band: " + band.join(' · ') : "") },
      { time: "8:00 – 8:30 AM", act: "Logistics Preparation", ic: p.icLogistics, details: p.mbrLogistics },
      { time: "8:30 – 9:00 AM\n(30 min)", act: "Registration", ic: p.icRegistration, details: p.mbrRegistration },
      { time: "8:30 – 9:00 AM", act: "Ushering", ic: p.icUshering, details: p.mbrUshering },
      { time: "9:00 – 9:15 AM\n(15 min)", act: "Pre-Fellowship\n(Guide Questions)", ic: p.icPreFellowship, details: pre.join('\n') },
      { time: "9:15 – 9:35 AM\n(20 min)", act: "Ice Breaker / Games", ic: p.icIceBreaker, details: ice.join('\n') },
      { time: "9:15 – 9:35 AM", act: "Food Preparation", ic: p.icFood, details: p.mbrFood },
      { time: "9:35 – 9:50 AM\n(15 min)", act: "Praise & Worship\n(EXALT MOVEMENT)", ic: worshipLead, details: "Team: EXALT MOVEMENT" },
      { time: "9:35 – 9:50 AM", act: "Opening Prayer", ic: p.icOpeningPrayer, details: p.mbrOpeningPrayer }
    ];
    rows.push(
      { time: "9:50 – 10:30 AM\n(40 min)", act: "Message" + (p.topic ? " — " + p.topic : ""), ic: p.icSpeaker, details: "" },
      { time: "10:30 – 11:00 AM\n(30 min)", act: "Breakout Session\n(Groups of 4) & Snacks", ic: p.icBreakout || "CORE TEAM", details: "" },
      { time: "11:00 – 11:30 AM\n(30 min)", act: "Open Forum / Q&A", ic: hostStr + " / CORE TEAM", details: "" },
      { time: "11:30 – 11:40 AM\n(10 min)", act: "Birthday & First-Timer Appreciation\nAnnouncements, Group Photo & Closing Prayer", ic: hostStr, details: "" },
      { time: "11:40 AM onwards", act: "Post-Fellowship\nCore Team & Volunteers Planning Meeting", ic: p.icPostFellowship, details: "" }
    );
    return rows;
  }

  /* Christmas Party (Dec 19): a FIXED run-through. Time and activity never change; the leader only types who is
     in charge. Row = [time, activity, lead pattern, lead if nothing typed, example shown in the box].
     {x} is what the leader typed and {h} is the hosts. null for the pattern means the lead comes from the
     Message Speaker field. This table is mirrored in Code.gs (XMAS_ROWS_), keep the two the same. */
  var XMAS_ROWS = [
    ['7:45–8:00 AM', 'Volunteers’ Huddle, Prayer & Final Briefing', '{x}', 'TBA', 'e.g. Bro. Isagani Castillo'],
    ['8:00–8:40 AM', 'Hall, sound, lighting, decorations, and PotBless area setup', 'Media, Logistics & PotBless Teams; {x}', 'Media, Logistics & PotBless Teams', 'e.g. Bro. Victor for logistics'],
    ['8:30–8:45 AM', 'Worship team sound check', '{x} / EXALT MOVEMENT', 'EXALT MOVEMENT', 'Worship lead (optional)'],
    ['8:45–9:00 AM', 'Registration, team-color sticker distribution, and PotBless drop-off', '{x} & PotBless Team', 'PotBless Team', 'e.g. Bro. Benj Manalili, Bro. Ramon'],
    ['9:00–9:05 AM', 'Welcome, program overview, and opening prayer', '{h} / {x}', '{h}', 'Opening prayer, e.g. Bro. Daniel'],
    ['9:05–9:30 AM', 'Christmas Connections — mingle-and-meet icebreaker', '{x} / Games Team', 'Games Team', 'e.g. Bro. Paulo'],
    ['9:30–9:40 AM', 'Christmas Praise & Worship', '{x} / EXALT MOVEMENT', 'EXALT MOVEMENT', 'Worship lead (optional)'],
    ['9:40–9:55 AM', 'Short Christmas Message', null, 'TBA', ''],
    ['9:55–10:20 AM', 'Christmas Team Trivia — lighthearted questions about Christmas, carols, and the season', '{x} / Games Team', 'Games Team', 'Emcee (optional)'],
    ['10:20–10:25 AM', 'Raffle Draw — Round 1', '{x} / Raffle Team', 'Raffle Team', 'Raffle in-charge (optional)'],
    ['10:25–11:00 AM', 'PotBless Feast & Fellowship', '{x} / PotBless and Ushering Teams', 'PotBless and Ushering Teams', 'PotBless in-charge (optional)'],
    ['11:00–11:25 AM', 'MoveMenT Christmas Game Challenge — Christmas relay or “Name That Christmas Carol”', '{x} / Games Team / EXALT MOVEMENT', 'Games Team / EXALT MOVEMENT', 'Emcee (optional)'],
    ['11:25–11:35 AM', 'Grand-Prize Raffle Draw', '{x} / Raffle Team', 'Raffle Team', 'Raffle in-charge (optional)'],
    ['11:35–11:40 AM', 'Birthday and first-timer appreciation, thank-yous, and group photo', '{h}', '{h}', ''],
    ['11:40–11:45 AM', 'Closing prayer and formal program close', '{x} / {h}', '{h}', 'Closing prayer, e.g. Bro. Daniel'],
    ['11:45 AM–12:00 PM', 'Departure and light cleanup', '{x} / All volunteers', 'All volunteers', 'Cleanup in-charge (optional)']
  ];
  XMAS_ROWS.forEach(function (r, i) { PROG_FIELDS.push('xc' + i); });

  function christmasSchedule(p) {
    var hosts = p.host1 ? p.host1 + (p.host2 ? ' & ' + p.host2 : '') : 'Hosts';
    return XMAS_ROWS.map(function (r, i) {
      var typed = i === 7 ? '' : String(p['xc' + i] || '').replace(/\s+/g, ' ').trim();
      var lead;
      if (r[2] === null) lead = p.icSpeaker || r[3];
      else lead = (typed ? r[2].replace('{x}', function () { return typed; }) : r[3]);
      lead = lead.replace(/\{h\}/g, function () { return hosts; });
      return { time: r[0], act: r[1], ic: lead, details: '' };
    });
  }

  /* The input boxes for the fixed rows are built once, here, so the form helpers find them like any other field. */
  (function buildChristmasInputs() {
    var box = $('xmas-rows');
    XMAS_ROWS.forEach(function (r, i) {
      var wrap = el('div', 'field');
      var label = el('label', '', r[0] + '  ·  ' + r[1]);
      label.setAttribute('for', 'p_xc' + i);
      wrap.appendChild(label);
      if (r[2] === null) {
        wrap.appendChild(el('p', 'hint', 'Uses the Message Speaker from section 2 above.'));
      } else {
        var inp = document.createElement('input');
        inp.type = 'text'; inp.id = 'p_xc' + i; inp.name = 'xc' + i; inp.maxLength = 120; inp.autocomplete = 'off';
        inp.placeholder = r[4] || (r[3].indexOf('{h}') === 0 ? 'Leave empty for the hosts' : '');
        wrap.appendChild(inp);
        var base = r[3] === '{h}' ? 'the hosts' : r[3];
        wrap.appendChild(el('p', 'hint', r[3] === 'TBA' ? 'Empty shows TBA.' : 'Empty shows: ' + base));
      }
      box.appendChild(wrap);
    });
  })();

  function customSchedule(p) {
    return cleanCustom(p.customRows).filter(function (r) { return r.t || r.a || r.i || r.d; }).map(function (r) {
      return { time: r.t, act: r.a, ic: r.i, details: r.d };
    });
  }

  /* ----- Custom programme editor: one card per row, with reorder / add / remove ----- */
  var CU_FIELDS = [['t', 'Time', 'e.g. 9:15 – 9:35 AM'], ['a', 'Activity', 'What is happening'], ['i', 'Person in charge', 'e.g. Bro. Juan'], ['d', 'Members / details', 'Who is helping, notes']];

  function customRowEl(r, i) {
    var card = el('div', 'cu-row');
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', 'Row ' + (i + 1));
    var head = el('div', 'cu-head');
    head.appendChild(el('span', 'cu-num', 'Row ' + (i + 1)));
    var tools = el('div', 'cu-btns');
    [['up', '↑ Up', 'Move row ' + (i + 1) + ' up', i === 0],
     ['down', '↓ Down', 'Move row ' + (i + 1) + ' down', i === customRows.length - 1],
     ['add', '+ Below', 'Add a row below row ' + (i + 1), customRows.length >= CU_MAX],
     ['del', 'Remove', 'Remove row ' + (i + 1), false]].forEach(function (b) {
      var btn = el('button', 'btn-pill' + (b[0] === 'del' ? ' ghost' : ''), b[1]);
      btn.type = 'button';
      btn.setAttribute('data-act', b[0]);
      btn.setAttribute('data-i', String(i));
      btn.setAttribute('aria-label', b[2]);
      btn.disabled = b[3];
      tools.appendChild(btn);
    });
    head.appendChild(tools);
    card.appendChild(head);
    [[0, 1], [2, 3]].forEach(function (pair) {
      var row = el('div', 'row');
      pair.forEach(function (n) {
        var f = CU_FIELDS[n];
        var wrap = el('div', 'field');
        var label = el('label', '', f[1]);
        label.setAttribute('for', 'cu_' + f[0] + i);
        var inp = document.createElement('input');
        inp.type = 'text'; inp.id = 'cu_' + f[0] + i; inp.setAttribute('data-k', f[0]); inp.setAttribute('data-i', String(i));
        inp.maxLength = CU_LIMITS[f[0]]; inp.autocomplete = 'off'; inp.placeholder = f[2];
        inp.value = r[f[0]] || '';
        wrap.appendChild(label);
        wrap.appendChild(inp);
        row.appendChild(wrap);
      });
      card.appendChild(row);
    });
    return card;
  }

  function customSize() { return byteLen(JSON.stringify(readProgramForm())); }
  function updateCustomCount() {
    var pct = Math.round(customSize() / PROG_BYTES * 100);
    $('cu-count').textContent = customRows.length + ' of ' + CU_MAX + ' rows. Using ' + pct + '% of the space for a saved programme.' +
      (pct > 100 ? ' Too long to save: shorten or remove some rows.' : '');
  }

  function renderCustomEditor(focus) {
    var box = $('cu-rows');
    box.innerHTML = '';
    if (!customRows.length) box.appendChild(el('p', 'hint', 'No rows yet. Add one below, or start from the Standard or Christmas schedule.'));
    customRows.forEach(function (r, i) { box.appendChild(customRowEl(r, i)); });
    $('btn-cu-add').disabled = customRows.length >= CU_MAX;
    updateCustomCount();
    if (!focus) return;
    var target = focus.btn ? box.querySelector('button[data-act="' + focus.btn + '"][data-i="' + focus.i + '"]:not(:disabled)') : null;
    if (!target) target = $('cu_t' + focus.i);
    if (target) target.focus();
  }
  function customChanged(focus) {
    renderCustomEditor(focus);
    renderRundown();
    markDirty();
  }

  $('cu-rows').addEventListener('input', function (e) {
    var k = e.target.getAttribute && e.target.getAttribute('data-k');
    if (!k) return;
    var i = Number(e.target.getAttribute('data-i'));
    if (customRows[i]) customRows[i][k] = e.target.value;
    updateCustomCount();
  });
  $('cu-rows').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!b || b.disabled) return;
    var i = Number(b.getAttribute('data-i')), act = b.getAttribute('data-act');
    var blank = function () { return { t: '', a: '', i: '', d: '' }; };
    if (act === 'up' && i > 0) {
      customRows.splice(i - 1, 0, customRows.splice(i, 1)[0]);
      customChanged({ btn: 'up', i: i - 1 });
    } else if (act === 'down' && i < customRows.length - 1) {
      customRows.splice(i + 1, 0, customRows.splice(i, 1)[0]);
      customChanged({ btn: 'down', i: i + 1 });
    } else if (act === 'add' && customRows.length < CU_MAX) {
      customRows.splice(i + 1, 0, blank());
      customChanged({ i: i + 1 });
    } else if (act === 'del') {
      var removed = customRows.splice(i, 1)[0];
      customChanged({ i: Math.min(i, customRows.length - 1) });
      toast('Removed row ' + (i + 1) + '.', 'info', { action: { label: 'Undo', fn: function () {
        if (customRows.length < CU_MAX) { customRows.splice(i, 0, removed); customChanged({ i: i }); }
      } }, ms: 8000 });
    }
  });
  $('btn-cu-add').addEventListener('click', function () {
    if (customRows.length >= CU_MAX) return;
    customRows.push({ t: '', a: '', i: '', d: '' });
    customChanged({ i: customRows.length - 1 });
  });

  function seedCustom(type) {
    var hasText = customRows.some(function (r) { return r.t || r.a || r.i || r.d; });
    if (hasText && !window.confirm('Replace the current custom rows with the ' + (type === 'christmas' ? 'Christmas' : 'Standard') + ' schedule?')) return;
    var before = customRows.slice();
    var p = readProgramForm();
    p.progType = type;
    var flat = function (s, sep) { return String(s || '').replace(/\s*\n\s*/g, sep); };
    customRows = cleanCustom(buildSchedule(p).map(function (r) {
      return { t: flat(r.time, ' '), a: flat(r.act, ' '), i: flat(r.ic, ' '), d: flat(r.details, ' · ') };
    }));
    customChanged({ i: 0 });
    toast('Loaded ' + customRows.length + ' rows. Edit anything you like.', 'info', hasText ? { action: { label: 'Undo', fn: function () { customRows = before; customChanged(); } }, ms: 8000 } : undefined);
  }
  $('btn-cu-std').addEventListener('click', function () { seedCustom(''); });
  $('btn-cu-xmas').addEventListener('click', function () { seedCustom('christmas'); });

  function eventName(p) { return p.progType === 'christmas' ? "CHRISTMAS PARTY" : p.progType === 'custom' ? "PROGRAMME" : "MEN'S GATHERING"; }

  function renderRundown() {
    var p = readProgramForm();
    var topic = p.topic || eventName(p);
    var venue = p.venue ? " | " + p.venue : "";
    var dateStr = p.eventDate ? " | " + p.eventDate : "";
    $('rd-topic-display').textContent = topic.toUpperCase();
    $('rd-speaker-display').textContent = p.icSpeaker ? "Speaker: " + p.icSpeaker : "CCF KAWIT MOVEMEN-T";
    $('rd-meta-display').textContent = eventName(p) + venue + dateStr;
    $('rd-hosts-display').textContent = "PROGRAMME HOSTS: " + (p.host1 || "—") + (p.host2 ? " & " + p.host2 : "");

    var tbody = $('rundown-tbody');
    tbody.innerHTML = '';
    buildSchedule(p).forEach(function (row) {
      var tr = document.createElement('tr');
      tr.appendChild(el('td', 'td-time', row.time));
      tr.appendChild(el('td', 'td-act', row.act));
      tr.appendChild(el('td', 'td-ic', row.ic || '—'));
      tr.appendChild(el('td', 'td-details', row.details || ''));
      tbody.appendChild(tr);
    });
  }

  function buildTextRundown(p) {
    var oneLine = function (s) { return String(s || '').replace(/\s*\n\s*/g, ' – ').trim(); };
    var lines = [
      "*CCF KAWIT MOVEMEN-T — EVENT RUNDOWN*",
      "*Topic / Theme:* " + (p.topic || eventName(p)),
      "*Venue:* " + (p.venue || "CCF Kawit Worship Hall"),
      "*Date:* " + (p.eventDate || "TBA"),
      "*Hosts:* " + (p.host1 || "—") + (p.host2 ? " & " + p.host2 : ""),
      "*Speaker:* " + (p.icSpeaker || "TBA"),
      "",
      "SCHEDULE & ASSIGNMENTS",
      "----------------------"
    ];
    buildSchedule(p).forEach(function (r) {
      var t = oneLine(r.time).replace(/\s*–\s*\(\d+ min\)$/, '');
      var line = "• " + (t ? "*" + t + "* — " : "") + oneLine(r.act);
      var who = oneLine(r.ic);
      if (who) line += " (" + who + ")";
      lines.push(line);
    });
    return lines.join('\n');
  }

  $('form-program').addEventListener('input', function () { applyProgType(); renderRundown(); markDirty(); });

  $('btn-prog-defaults').addEventListener('click', function () {
    fillProgramForm(Object.assign({}, TEMPLATE_DEFAULTS, { customRows: customRows }));   // keep any custom rows
    markDirty();
    toast('Loaded the standard MoveMent template sample values.', 'info');
  });
  $('btn-prog-clear').addEventListener('click', function () {
    if (!window.confirm('Clear every field in the programme form?')) return;
    var before = readProgramForm();
    fillProgramForm({});
    markDirty();
    toast('Cleared the programme form.', 'info', { action: { label: 'Undo', fn: function () { fillProgramForm(before); markDirty(); } }, ms: 8000 });
  });

  $('form-program').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-save-program');
    if (btn.disabled || !leaderPin) return;
    var msg = $('prog-save-msg');
    msg.textContent = '';
    if (customRows.length && customSize() > PROG_BYTES) {
      msg.style.color = 'var(--danger)';
      msg.textContent = 'The programme is too long to save. Shorten or remove some custom rows.';
      return;
    }
    setBusy(btn, true);
    rawApi('leaderSaveProgram', { pin: leaderPin, program: readProgramForm() }).then(function (res) {
      if (!res.ok) {
        msg.textContent = res.error || 'Could not save the programme.';
        msg.style.color = 'var(--danger)';
        if (res.code === 'PIN' || res.code === 'LOCKED') resetLeader();
        return;
      }
      msg.style.color = 'var(--success)';
      msg.textContent = 'Saved. Programme synced to Google Sheet (' + (res.updated || 'now') + ').';
      $('prog-last-saved').textContent = 'Last synced to Google Sheet: ' + (res.updated || 'Just now');
      clearDraft();
      setDraftState('All changes saved.', true);
      renderRundown();
    }).catch(function () {
      netError();
      msg.style.color = 'var(--danger)';
      msg.textContent = 'Not saved. Your draft is still kept on this device.';
    }).then(function () { setBusy(btn, false); });
  });

  /* ---------- Leader Hub: copy and print ---------- */
  var copyTimer = null;
  $('btn-copy-pass').addEventListener('click', function () {
    var code = $('pass-value').textContent;
    if (!code || code === '------' || code === 'Not set') return;
    copyText(code).then(function (ok) {
      if (!ok) { toast('Could not copy. The passcode is ' + code, 'warn'); return; }
      $('copy-pass-txt').textContent = 'Copied';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { $('copy-pass-txt').textContent = 'Copy'; }, 2500);
      toast('Passcode copied: ' + code, 'success');
    });
  });
  $('btn-gen-pass').addEventListener('click', function () {
    var n;
    if (window.crypto && crypto.getRandomValues) { var a = new Uint32Array(1); crypto.getRandomValues(a); n = 100000 + (a[0] % 900000); }
    else n = Math.floor(100000 + Math.random() * 900000);
    $('newPass').value = String(n);
  });
  $('btn-print-rundown').addEventListener('click', function () { window.print(); });
  $('btn-copy-rundown').addEventListener('click', function () {
    copyText(buildTextRundown(readProgramForm())).then(function (ok) {
      if (ok) toast('Text rundown copied. Paste it into Messenger or Viber.', 'success');
      else toast('Could not copy automatically. Use Print instead.', 'warn');
    });
  });

  /* ---------- Leader Hub: sign-in and security ---------- */
  function showLeaderPanel(res) {
    $('form-pin').hidden = true;
    $('leader-panel').hidden = false;
    $('pass-value').textContent = res.passcode || 'Not set';
    $('pass-updated').textContent = res.updated ? 'Last updated: ' + res.updated : 'Share this passcode with the registration desk.';
    renderDashboard(res.stats);
    var draft = lsGet(DRAFT_KEY, null);
    if (draft) {
      fillProgramForm(draft);
      dirty = true;
      setDraftState('Restored your unsaved draft.', false);
    } else {
      fillProgramForm(res.program || TEMPLATE_DEFAULTS);
    }
    renderRundown();
    fetchRoster(true);
    hub.onLogin.forEach(function (fn) { try { fn(); } catch (e) { /* a module must not break sign-in */ } });
  }

  $('form-pin').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-pin');
    if (btn.disabled) return;
    var pin = $('pin').value;
    $('err-pin').textContent = '';
    if (!pin) { $('err-pin').textContent = 'Please enter the leader PIN.'; return; }
    setBusy(btn, true);
    rawApi('leaderLogin', { pin: pin }).then(function (res) {
      if (!res.ok) { $('err-pin').textContent = res.error || 'Could not unlock.'; return; }
      leaderPin = pin;
      $('pin').value = '';
      showLeaderPanel(res);
    }).catch(function () { netError(); }).then(function () { setBusy(btn, false); });
  });

  $('form-pass').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-pass');
    if (btn.disabled || !leaderPin) return;
    var code = $('newPass').value.trim();
    $('err-newPass').textContent = '';
    $('pass-msg').textContent = '';
    if (code && !/^[A-Za-z0-9]{5,12}$/.test(code)) { $('err-newPass').textContent = 'Use 5 to 12 letters or numbers, no spaces.'; return; }
    setBusy(btn, true);
    rawApi('leaderSetPasscode', { pin: leaderPin, newPasscode: code }).then(function (res) {
      if (!res.ok) {
        $('err-newPass').textContent = res.error || 'Could not save.';
        if (res.code === 'PIN' || res.code === 'LOCKED') resetLeader();
        return;
      }
      setPass(res.passcode);   // keep this leader's own device signed in
      $('newPass').value = '';
      showLeaderPanel(res);
      $('pass-msg').textContent = 'Saved. Share the new passcode with the registration table.';
    }).catch(function () { netError(); }).then(function () { setBusy(btn, false); });
  });

  $('form-newpin').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('btn-newpin');
    if (btn.disabled || !leaderPin) return;
    var a = $('newPin').value, b = $('newPin2').value;
    $('err-newPin').textContent = '';
    $('pin-msg').textContent = '';
    if (a.length < 6) { $('err-newPin').textContent = 'The PIN must be at least 6 characters.'; return; }
    if (a !== b) { $('err-newPin').textContent = 'The two PINs do not match.'; return; }
    setBusy(btn, true);
    rawApi('leaderChangePin', { pin: leaderPin, newPin: a }).then(function (res) {
      if (!res.ok) { $('err-newPin').textContent = res.error || 'Could not change the PIN.'; return; }
      leaderPin = a;
      $('newPin').value = ''; $('newPin2').value = '';
      $('pin-msg').textContent = 'PIN changed. Tell the other core leaders.';
    }).catch(function () { netError(); }).then(function () { setBusy(btn, false); });
  });

  $('btn-leader-out').addEventListener('click', function () { show('home'); });

  /* ---------- SEASONAL THEME: CHRISTMAS (shared; see theme.js. Delete this call in January) ---------- */
  function seasonalTheme() {
    if (!window.CCFSeason) return;
    var home = $('screen-home'), done = $('screen-done');
    window.CCFSeason.init({ greetings: [
      { parent: home, before: home.firstChild, lead: 'Maligayang Pasko, MoveMent family!', rest: 'For to us a child is born. (Isaiah 9:6)' },
      { parent: done, before: $('done-msg').nextSibling, lead: 'Maligayang Pasko!', rest: 'Glory to God in the highest. (Luke 2:14)' }
    ] });
  }

  /* ---------- Start ---------- */
  seasonalTheme();
  updateBanner();
  if (getPass()) show('home'); else showGate();
  if (getPass()) flushQueue();
})();
