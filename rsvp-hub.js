/* Leader Hub: RSVP tab. Loaded after app.js and driven through window.CCFHub (the PIN stays inside app.js).
   Everything here talks to PIN-protected leader actions only. */
(function () {
  'use strict';
  var hub = window.CCFHub;
  if (!hub) return;
  var $ = function (id) { return document.getElementById(id); };
  var el = hub.el, toast = hub.toast;

  var data = null;            // last leaderRsvpList response
  var eventKey = '';          // event being viewed ('' = the active one)
  var filter = 'going';
  var query = '';
  var busy = false;
  var timer = null;
  var armed = null;           // { id, timer } while a Delete button is waiting for its second tap
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function fmtDate(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(s || '');
    return DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] + ', ' + MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
  }
  function fmtDeadline(s) {
    var m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
    if (!m) return '';
    var h = m[2] == null ? 23 : +m[2];
    return fmtDate(m[1]) + ', ' + (h % 12 || 12) + ':' + (m[3] == null ? '59' : m[3]) + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function setLive(state, text) { $('rv-live').setAttribute('data-state', state); $('rv-live-txt').textContent = text; }

  /* ---------- load ---------- */
  function load(silent) {
    if (!hub.hasPin() || busy) return Promise.resolve();
    busy = true;
    if (!silent) setLive('loading', 'Refreshing…');
    return hub.api('leaderRsvpList', { eventKey: eventKey }).then(function (res) {
      if (!res.ok) { setLive('error', res.error || 'Could not load. Retrying…'); return; }
      data = res;
      if (res.event) eventKey = res.event.key;
      render();
      setLive('live', 'Live · updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' }));
    }).catch(function () { setLive('error', 'Offline · retrying…'); })
      .then(function () { busy = false; schedule(); });
  }
  function schedule() {
    clearTimeout(timer); timer = null;
    if (!hub.hasPin() || document.hidden || hub.tab() !== 'rsvp') return;
    timer = setTimeout(function () { load(true); }, 20000);
  }

  /* ---------- derived views ---------- */
  function rows() { return (data && data.rsvps) || []; }
  function tokens() { return hub.fold(query).split(/\s+/).filter(Boolean); }
  function inFilter(r) {
    if (filter === 'going') return r.status !== 'Cancelled';
    if (filter === 'arrived') return r.status !== 'Cancelled' && r.arrivedCount > 0;
    if (filter === 'notarrived') return r.status !== 'Cancelled' && !(r.arrivedCount > 0);
    if (filter === 'cancelled') return r.status === 'Cancelled';
    if (filter === 'allergy') return r.status !== 'Cancelled' && !!r.notes;
    return true;
  }
  function matches(r) {
    if (!inFilter(r)) return false;
    if (!query) return true;
    var hay = hub.fold(r.name + ' ' + r.dish + ' ' + r.category);
    return tokens().every(function (t) { return hay.indexOf(t) !== -1; });
  }
  function view() {
    return rows().filter(matches).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' }); });
  }

  /* ---------- render ---------- */
  function render() {
    if (!data) return;
    if (data.none) {
      $('rv-title').textContent = 'No event yet';
      $('rv-when').textContent = 'Run setupSheets() once in the Apps Script editor to create the first event.';
      $('rv-state').textContent = '';
      return;
    }
    var ev = data.event, s = data.summary;

    // event picker (only when there is more than one event)
    var pickWrap = $('rv-pick-wrap'), pick = $('rv-pick');
    var sig = data.events.map(function (e) { return e.key + e.title + e.active; }).join('|');
    pickWrap.hidden = data.events.length < 2;
    if (data.events.length >= 2 && pick.getAttribute('data-sig') !== sig) {
      pick.innerHTML = '';
      data.events.forEach(function (e) {
        var o = el('option', '', e.title + (e.active ? ' (active)' : ''));
        o.value = e.key;
        pick.appendChild(o);
      });
      pick.setAttribute('data-sig', sig);
    }
    pick.value = ev.key;

    $('rv-title').textContent = ev.title;
    $('rv-when').textContent = fmtDate(ev.date) + (ev.deadline ? ' · RSVP by ' + fmtDeadline(ev.deadline) : '');
    var st = $('rv-state');
    var full = ev.cap && s.expected >= ev.cap;
    if (!ev.active) { st.textContent = 'Not taking RSVPs (inactive)'; st.setAttribute('data-k', 'off'); }
    else if (ev.deadlinePassed) { st.textContent = 'RSVP closed: the deadline has passed'; st.setAttribute('data-k', 'off'); }
    else if (full) { st.textContent = 'RSVP closed: ' + ev.cap + ' people reached'; st.setAttribute('data-k', 'off'); }
    else { st.textContent = 'Taking RSVPs' + (ev.cap ? ' · ' + s.expected + ' of ' + ev.cap + ' places' : ''); st.setAttribute('data-k', 'on'); }

    $('rv-going').textContent = s.going;
    $('rv-expected').textContent = s.expected;
    $('rv-split').textContent = plural(s.adults, 'adult') + ' + ' + plural(s.kids, 'kid');
    $('rv-plan').textContent = s.plan;
    $('rv-plan-sub').textContent = s.expected + ' + ' + s.buffer + '% buffer';
    $('rv-kids').textContent = s.kids;

    renderArrivals();
    renderFood();
    renderAllergies();
    renderList();
    fillForms(false);
  }

  /** Fills one "N of M RSVPs arrived" block. phase: 'today' | 'after' (anything else hides it). */
  function fillArrival(ids, ev, s) {
    var show = ev.phase === 'today' || ev.phase === 'after';
    $(ids.box).hidden = !show;
    if (!show) return;
    $(ids.n).textContent = s.arrivedRsvps;
    $(ids.of).textContent = s.going;
    var pct = s.going ? Math.round(s.arrivedRsvps / s.going * 100) : 0;
    $(ids.fill).style.width = pct + '%';
    $(ids.bar).setAttribute('aria-label', s.arrivedRsvps + ' of ' + s.going + ' RSVPs arrived');
    var missing = s.notYetArrived;
    $(ids.sub).textContent = plural(s.arrivedPeople, 'person', 'people') + ' counted at the door (' + s.expected + ' expected) · ' +
      (ev.phase === 'after' ? plural(missing, 'no-show') : plural(missing, 'RSVP') + ' not here yet');
  }
  function renderArrivals() {
    var ev = data.event, s = data.summary;
    fillArrival({ box: 'rv-arrival', n: 'rv-arr-n', of: 'rv-arr-of', fill: 'rv-arr-fill', bar: 'rv-arr-bar', sub: 'rv-arr-sub' }, ev, s);
    var on = ev.phase === 'today' || ev.phase === 'after';
    $('rv-chip-arrived').hidden = !on;
    $('rv-chip-notarrived').hidden = !on;
    $('rv-chip-notarrived-t').textContent = ev.phase === 'after' ? 'No-shows' : 'Not arrived';
    if (!on && (filter === 'arrived' || filter === 'notarrived')) filter = 'going';
  }

  function renderFood() {
    var host = $('rv-food');
    host.innerHTML = '';
    var food = data.food || [];
    if (!food.length) { host.appendChild(el('p', 'muted m-0', 'This event has no food categories.')); return; }
    food.forEach(function (c) {
      var row = el('div', 'rv-fc' + (c.target > 0 && c.gap > 0 ? ' gap' : ''));
      var head = el('div', 'rv-fc-head');
      head.appendChild(el('b', '', c.name));
      var note = c.target > 0 ? (c.gap > 0 ? 'Need ' + c.gap + ' more' : 'Covered') : plural(c.signed, 'dish', 'dishes');
      head.appendChild(el('span', 'rv-fc-note', c.signed + (c.target > 0 ? ' of ' + c.target : '') + ' · ' + note));
      row.appendChild(head);
      if (c.target > 0) {
        var bar = el('div', 'rv-bar');
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', c.signed + ' of ' + c.target + ' ' + c.name + ' dishes signed up');
        var fill = el('span', 'rv-bar-fill');
        fill.style.width = Math.min(100, Math.round(c.signed / c.target * 100)) + '%';
        bar.appendChild(fill);
        row.appendChild(bar);
      }
      if (c.dishes.length) row.appendChild(el('p', 'rv-dishes', c.dishes.map(function (d) { return (d.dish || 'unnamed dish') + ' (' + d.who + ')'; }).join(' · ')));
      host.appendChild(row);
    });
    if (data.summary.notBringing) host.appendChild(el('p', 'muted m-0', plural(data.summary.notBringing, 'RSVP') + ' not bringing food.'));
  }

  function renderAllergies() {
    var ul = $('rv-allergy');
    ul.innerHTML = '';
    var list = rows().filter(function (r) { return r.status !== 'Cancelled' && r.notes; });
    if (!list.length) { ul.appendChild(el('li', 'muted', 'No allergies or dietary needs reported yet.')); return; }
    list.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }).forEach(function (r) {
      var li = el('li');
      li.appendChild(el('b', '', r.name));
      li.appendChild(document.createTextNode(': ' + r.notes));
      ul.appendChild(li);
    });
  }

  function renderList() {
    var all = rows();
    var counts = {
      going: all.filter(function (r) { return r.status !== 'Cancelled'; }).length,
      all: all.length,
      cancelled: all.filter(function (r) { return r.status === 'Cancelled'; }).length,
      allergy: all.filter(function (r) { return r.status !== 'Cancelled' && r.notes; }).length,
      arrived: all.filter(function (r) { return r.status !== 'Cancelled' && r.arrivedCount > 0; }).length,
      notarrived: all.filter(function (r) { return r.status !== 'Cancelled' && !(r.arrivedCount > 0); }).length
    };
    Object.keys(counts).forEach(function (k) { $('rv-c-' + k).textContent = counts[k]; });
    document.querySelectorAll('.rchip').forEach(function (c) {
      var on = c.getAttribute('data-rv') === filter;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    var list = view();
    var inView = all.filter(inFilter).length;
    $('rv-count').textContent = query ? list.length + ' of ' + inView + (inView === 1 ? ' RSVP' : ' RSVPs') + ' match' : '';
    $('rv-clear').hidden = !query;
    var people = list.reduce(function (n, r) { return n + r.adults + r.kids; }, 0);
    var after = data && data.event && data.event.phase === 'after';
    $('rv-p-title').textContent = ({
      going: 'RSVPs: GOING', all: 'ALL RSVPs', cancelled: 'CANCELLED RSVPs', allergy: 'ALLERGIES AND DIETARY NEEDS',
      arrived: 'RSVPs: ARRIVED', notarrived: after ? 'RSVPs: NO-SHOWS' : 'RSVPs: NOT ARRIVED YET'
    })[filter];
    $('rv-p-summary').textContent = plural(list.length, 'RSVP') + ' listed · ' + plural(people, 'person', 'people') + (query ? ' · filtered by "' + query + '"' : '');

    var tb = $('rv-tbody');
    tb.innerHTML = '';
    if (!list.length) {
      var tr0 = document.createElement('tr');
      var td0 = el('td', 'roster-empty', query ? 'No RSVP matches "' + query + '".' : 'No RSVPs in this view yet.');
      td0.colSpan = 6;
      tr0.appendChild(td0);
      tb.appendChild(tr0);
      return;
    }
    list.forEach(function (r, i) {
      var tr = document.createElement('tr');
      if (r.status === 'Cancelled') tr.className = 'is-cancelled';
      tr.appendChild(el('td', 'c-no', String(i + 1)));
      var tdName = el('td', 'c-name');
      hub.highlightInto(tdName, r.name, query);
      if (r.memberId) tdName.appendChild(el('span', 'tag-first', 'MEMBER'));
      if (r.status === 'Cancelled') tdName.appendChild(el('span', 'tag-flag', 'Cancelled'));
      var sub = [];
      if (r.category) sub.push(r.category + (r.dish ? ': ' + r.dish : ''));
      if (r.notes) sub.push('Allergy: ' + r.notes);
      if (r.arrivedCount > 0) sub.push('Arrived' + (r.arrivedAt ? ' ' + r.arrivedAt : '') + ' · ' + plural(r.arrivedCount, 'person', 'people') + ' counted');
      if (sub.length) tdName.appendChild(el('div', 'rv-note', sub.join(' · ')));
      tr.appendChild(tdName);
      var tdP = el('td', 'c-age rv-people', String(r.adults + r.kids));
      tdP.appendChild(el('div', 'rv-note', r.adults + 'A' + (r.kids ? ' + ' + r.kids + 'K' : '')));
      tr.appendChild(tdP);
      var tdB = el('td', 'col-opt');
      if (r.category) hub.highlightInto(tdB, r.category + (r.dish ? ': ' + r.dish : ''), query);
      tr.appendChild(tdB);
      tr.appendChild(el('td', 'col-opt', r.contact || ''));
      tr.appendChild(actionCell(r));
      tb.appendChild(tr);
    });
  }

  function actionCell(r) {
    var td = el('td', 'c-act no-print rv-acts');
    var cancelled = r.status === 'Cancelled';
    var b1 = el('button', 'row-btn' + (cancelled ? '' : ' undo'), cancelled ? 'Restore' : 'Cancel');
    b1.type = 'button';
    b1.setAttribute('aria-label', (cancelled ? 'Restore the RSVP of ' : 'Cancel the RSVP of ') + r.name);
    b1.addEventListener('click', function () { edit(r, cancelled ? 'restore' : 'cancel', b1); });
    td.appendChild(b1);
    var b2 = el('button', 'row-btn undo', armed && armed.id === r.id ? 'Sure?' : 'Delete');
    b2.type = 'button';
    b2.setAttribute('aria-label', 'Delete the RSVP of ' + r.name);
    b2.addEventListener('click', function () {
      if (armed && armed.id === r.id) { clearTimeout(armed.timer); armed = null; edit(r, 'delete', b2); return; }
      if (armed) clearTimeout(armed.timer);
      armed = { id: r.id, timer: setTimeout(function () { armed = null; renderList(); }, 4000) };
      renderList();
    });
    td.appendChild(b2);
    return td;
  }

  function edit(r, op, btn) {
    btn.disabled = true;
    hub.api('leaderRsvpEdit', { rsvpId: r.id, op: op }).then(function (res) {
      if (!res.ok) { toast(res.error || 'That did not work. Please try again.'); return; }
      var msg = { cancel: 'RSVP cancelled: ', restore: 'RSVP restored: ', delete: 'RSVP deleted: ' }[op] + r.name;
      toast(msg, 'success', op === 'cancel' ? { action: { label: 'Undo', fn: function () { edit(r, 'restore', document.createElement('button')); } } } : {});
    }).catch(function () { hub.netError(); }).then(function () { load(true); });
  }

  /* ---------- search, filters, export ---------- */
  document.querySelectorAll('.rchip').forEach(function (c) {
    c.addEventListener('click', function () { filter = c.getAttribute('data-rv'); renderList(); });
  });
  $('rv-q').addEventListener('input', function () { query = $('rv-q').value.trim(); renderList(); });
  function clearSearch() { $('rv-q').value = ''; query = ''; renderList(); $('rv-q').focus(); }
  $('rv-clear').addEventListener('click', clearSearch);
  $('rv-q').addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('rv-q').value) { e.preventDefault(); clearSearch(); } });
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!hub.hasPin() || hub.tab() !== 'rsvp') return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    e.preventDefault();
    $('rv-q').focus();
    $('rv-q').select();
  });
  $('rv-pick').addEventListener('change', function () { eventKey = $('rv-pick').value; data = null; $('rv-tbody').innerHTML = ''; load(false); });
  $('rv-refresh').addEventListener('click', function () { load(false); });
  $('rv-print').addEventListener('click', function () { window.print(); });
  $('rv-link').addEventListener('click', function () {
    var url = new URL('rsvp.html', location.href);
    url.search = ''; url.hash = '';
    hub.copyText(url.href).then(function (ok) {
      if (ok) toast('RSVP link copied. Paste it into your group chat.', 'success');
      else toast('Could not copy. The link is: ' + url.href, 'warn');
    });
  });
  $('rv-csv').addEventListener('click', function () {
    var list = view();
    if (!list.length) { toast('Nothing to export in this view.', 'warn'); return; }
    var head = ['Name', 'Contact', 'Adults', 'Kids', 'Bringing', 'Dish', 'Allergy/Dietary', 'Member ID', 'Status', 'RSVP at', 'Arrived', 'Arrived at'];
    var lines = [head.map(hub.csvCell).join(',')];
    list.forEach(function (r) {
      lines.push([r.name, r.contact, r.adults, r.kids, r.category, r.dish, r.notes, r.memberId, r.status, r.when, r.arrivedCount || '', r.arrivedAt]
        .map(hub.csvCell).join(','));
    });
    hub.download(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
      'rsvps-' + (eventKey || 'event') + '-' + filter + '-' + new Date().toISOString().slice(0, 10) + '.csv');
    toast('Exported ' + plural(list.length, 'RSVP') + '.', 'success');
  });

  /* ---------- forms: add by hand, settings, duplicate ---------- */
  function fieldErr(id, msg) { $(id).closest('.field').classList.add('invalid'); $('err-' + id).textContent = msg; }
  function resetErr(form) {
    form.querySelectorAll('.err').forEach(function (n) { n.textContent = ''; });
    form.querySelectorAll('.field.invalid').forEach(function (n) { n.classList.remove('invalid'); });
  }
  function toLocalInput(s) {
    var m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/);
    return m ? m[1] + 'T' + ('0' + m[2]).slice(-2) + ':' + m[3] : '';
  }

  /** Fill the settings form and the category list in the add form. `force` overwrites what you are typing. */
  function fillForms(force) {
    if (!data || !data.event) return;
    var ev = data.event;
    var sig = [ev.key, ev.title, ev.date, ev.deadline, ev.cap, ev.buffer, ev.catsRaw, ev.active].join('|');
    var f = $('rv-set');
    if ((force || f.getAttribute('data-sig') !== sig) && (force || !f.contains(document.activeElement))) {
      $('rv-s-title').value = ev.title;
      $('rv-s-date').value = ev.date;
      $('rv-s-deadline').value = toLocalInput(ev.deadline);
      $('rv-s-cap').value = ev.cap || 0;
      $('rv-s-buffer').value = ev.buffer;
      $('rv-s-cats').value = ev.catsRaw;
      $('rv-s-active').checked = !!ev.active;
      f.setAttribute('data-sig', sig);
    }
    var sel = $('rv-a-cat');
    var catSig = (ev.categories || []).map(function (c) { return c.name; }).join('|');
    if (sel.getAttribute('data-sig') !== catSig) {
      sel.innerHTML = '';
      var none = el('option', '', 'Not bringing food');
      none.value = '';
      sel.appendChild(none);
      (ev.categories || []).forEach(function (c) { var o = el('option', '', c.name); o.value = c.name; sel.appendChild(o); });
      sel.setAttribute('data-sig', catSig);
    }
  }

  $('rv-add').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('rv-a-save');
    if (btn.disabled) return;
    resetErr($('rv-add'));
    var g = function (id) { return ($(id).value || '').trim().replace(/\s+/g, ' '); };
    var d = {
      eventKey: eventKey, name: g('rv-a-name'), contact: g('rv-a-contact'), adults: g('rv-a-adults'), kids: g('rv-a-kids'),
      category: $('rv-a-cat').value, dish: g('rv-a-dish'), notes: g('rv-a-notes')
    };
    var bad = false;
    if (d.name.length < 2) { fieldErr('rv-a-name', 'Please enter a name.'); bad = true; }
    if (!/^09\d{9}$/.test(hub.normalizePhone(d.contact))) { fieldErr('rv-a-contact', 'Enter a valid mobile number, e.g. 09171234567.'); bad = true; }
    var a = Number(d.adults);
    if (!d.adults || !isFinite(a) || a < 1 || a > 20) { fieldErr('rv-a-adults', 'Enter 1 to 20.'); bad = true; }
    var k = d.kids === '' ? 0 : Number(d.kids);
    if (!isFinite(k) || k < 0 || k > 20) { fieldErr('rv-a-kids', 'Enter 0 to 20.'); bad = true; }
    if (bad) return;
    hub.setBusy(btn, true);
    hub.api('leaderRsvpAdd', d).then(function (res) {
      if (!res.ok) { $('err-rv-a-form').textContent = res.error || 'Could not add the RSVP.'; return; }
      toast(res.status === 'updated' ? 'That mobile number already had an RSVP, so it was updated.' : 'RSVP added.', 'success');
      ['rv-a-name', 'rv-a-contact', 'rv-a-dish', 'rv-a-notes'].forEach(function (id) { $(id).value = ''; });
      $('rv-a-adults').value = 1;
      $('rv-a-kids').value = 0;
      $('rv-a-cat').value = '';
      return load(true);
    }).catch(function () { hub.netError(); }).then(function () { hub.setBusy(btn, false); });
  });

  $('rv-set').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('rv-s-save');
    if (btn.disabled || !data || !data.event) return;
    resetErr($('rv-set'));
    $('rv-s-msg').textContent = '';
    var dl = $('rv-s-deadline').value;
    var d = {
      eventKey: data.event.key, title: $('rv-s-title').value, date: $('rv-s-date').value, deadline: dl ? dl.replace('T', ' ') : '',
      cap: $('rv-s-cap').value, buffer: $('rv-s-buffer').value, categories: $('rv-s-cats').value, active: $('rv-s-active').checked
    };
    hub.setBusy(btn, true);
    hub.api('leaderEventSave', d).then(function (res) {
      if (!res.ok) { $('err-rv-s-form').textContent = res.error || 'Could not save.'; return; }
      $('rv-s-msg').textContent = 'Saved.';
      $('rv-set').removeAttribute('data-sig');
      return load(true).then(function () { fillForms(true); });
    }).catch(function () { hub.netError(); }).then(function () { hub.setBusy(btn, false); });
  });

  $('rv-dup').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('rv-d-save');
    if (btn.disabled || !data || !data.event) return;
    $('err-rv-d-form').textContent = '';
    hub.setBusy(btn, true);
    hub.api('leaderEventDuplicate', { fromKey: data.event.key, title: $('rv-d-title').value, date: $('rv-d-date').value }).then(function (res) {
      if (!res.ok) { $('err-rv-d-form').textContent = res.error || 'Could not create the event.'; return; }
      toast('New event created and set as the active one.', 'success');
      $('rv-d-title').value = '';
      $('rv-d-date').value = '';
      eventKey = res.eventKey;
      data = null;
      return load(true).then(function () { fillForms(true); });
    }).catch(function () { hub.netError(); }).then(function () { hub.setBusy(btn, false); });
  });

  /* ---------- dashboard card: arrivals vs RSVPs (quiet unless an RSVP event is happening today or has passed) ---------- */
  var dashTimer = null;
  function dashLoad() {
    clearTimeout(dashTimer); dashTimer = null;
    if (!hub.hasPin() || hub.tab() !== 'overview') return;
    hub.api('leaderRsvpList', { eventKey: '' }).then(function (res) {
      if (!res || !res.ok || res.none || !res.event) { $('dash-rsvp').hidden = true; return; }
      // The dashboard only cares about the event happening today. Past events live in the RSVPs tab.
      if (res.event.phase !== 'today') { $('dash-rsvp').hidden = true; return; }
      fillArrival({ box: 'dash-rsvp', n: 'dash-rsvp-n', of: 'dash-rsvp-of', fill: 'dash-rsvp-fill', bar: 'dash-rsvp-bar', sub: 'dash-rsvp-sub' }, res.event, res.summary);
      $('dash-rsvp-h').textContent = res.event.title + ': RSVP arrivals';
    }).catch(function () { /* stay quiet: this card is optional */ })
      .then(function () {
        if (hub.hasPin() && hub.tab() === 'overview' && !document.hidden && !$('dash-rsvp').hidden) dashTimer = setTimeout(dashLoad, 20000);
      });
  }
  $('dash-rsvp-go').addEventListener('click', function () { filter = 'notarrived'; eventKey = ''; hub.goTab('rsvp'); });

  /* ---------- hub hooks ---------- */
  hub.onTab.overview = dashLoad;
  hub.onLogin.push(dashLoad);
  hub.onTab.rsvp = function () { renderList(); setLive('loading', 'Connecting…'); load(true); };
  hub.onReset.push(function () {
    clearTimeout(timer);
    timer = null;
    clearTimeout(dashTimer);
    dashTimer = null;
    $('dash-rsvp').hidden = true;
    $('rv-arrival').hidden = true;
    $('rv-chip-arrived').hidden = true;
    $('rv-chip-notarrived').hidden = true;
    if (armed) { clearTimeout(armed.timer); armed = null; }
    data = null; eventKey = ''; filter = 'going'; query = ''; busy = false;
    $('rv-q').value = '';
    $('rv-count').textContent = '';
    $('rv-clear').hidden = true;
    $('rv-tbody').innerHTML = '';
    $('rv-food').innerHTML = '';
    $('rv-allergy').innerHTML = '';
    $('rv-pick').innerHTML = '';
    $('rv-pick').removeAttribute('data-sig');
    $('rv-pick-wrap').hidden = true;
    $('rv-set').removeAttribute('data-sig');
    $('rv-a-cat').removeAttribute('data-sig');
    ['rv-going', 'rv-expected', 'rv-plan', 'rv-kids'].forEach(function (id) { $(id).textContent = '—'; });
    $('rv-title').textContent = 'Event RSVPs';
    $('rv-when').textContent = '';
    $('rv-state').textContent = '';
    ['rv-a-name', 'rv-a-contact', 'rv-a-dish', 'rv-a-notes', 'rv-d-title', 'rv-d-date'].forEach(function (id) { $(id).value = ''; });
    document.querySelectorAll('#lview-rsvp .err').forEach(function (n) { n.textContent = ''; });
    document.querySelectorAll('#lview-rsvp details').forEach(function (d) { d.open = false; });
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && hub.hasPin() && hub.tab() === 'rsvp') load(true);
  });
})();
