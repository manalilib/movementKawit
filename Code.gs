/**
 * CCF Kawit MoveMent – Registration & Attendance back end (Google Apps Script)
 *
 * SHEETS
 *  - "Members"      One row per person (master list). Attendance is stored as one
 *                   column per event date (e.g. 29-AUG-2026). The cell holds the
 *                   check-in time. Date columns are added automatically.
 *  - "First Timers" A log of first-time registrations (for follow-up).
 *
 * Run setupSheets() once, then deploy as a Web App (see README.md).
 */

var TZ = 'Asia/Manila';
var ID_PREFIX = 'CCFK-';
var MEMBERS = 'Members';
var FIRST_TIMERS = 'First Timers';
var PROGRAM_SHEET = 'Program';
var EVENTS_SHEET = 'Events';
var RSVPS_SHEET = 'RSVPs';
var DRAWS_SHEET = 'Raffle Draws';
var DRAW_HEADERS = ['Timestamp', 'Event Key', 'Draw #', 'Prize', 'Winner', 'Pool Size', 'Redraw'];
var DRAW_MAX_PER_CALL = 50;

// Event pre-registration (RSVP). Additive tabs; nothing here touches Members or First Timers.
var EVENT_HEADERS = ['Event Key', 'Title', 'Date', 'RSVP Deadline', 'RSVP Cap', 'Buffer %', 'Food Categories', 'Active'];
var RSVP_HEADERS = ['Timestamp', 'RSVP ID', 'Event Key', 'Name', 'Contact', 'Adults', 'Kids', 'Bringing Category',
  'Bringing Dish', 'Allergy/Dietary Notes', 'Member ID', 'Status', 'Arrived Count', 'Arrived At'];
var RSVP_TEXT_COLS = ['Timestamp', 'RSVP ID', 'Event Key', 'Name', 'Contact', 'Bringing Category', 'Bringing Dish',
  'Allergy/Dietary Notes', 'Member ID', 'Status', 'Arrived At'];
var RSVP_HARD_CAP = 800;          // absolute number of RSVP rows, whatever the event cap says
var RSVP_RATE_PER_MIN = 40;       // public submissions per minute, whole site
var RSVP_PHONE_PER_10MIN = 6;     // public submissions per phone number per 10 minutes
var RSVP_MIN_FILL_MS = 3000;      // a human needs more than 3 seconds to fill the form
var RSVP_CLOSED_MSG = 'RSVP is closed. Walk-ins are welcome!';
var DEFAULT_CATEGORIES = 'Main:8, Side:6, Dessert:5, Drinks:5, Other:0';

// Security limits (see the SECURITY section at the bottom of this file).
var MAX_PASS_FAILS = 30;       // wrong passcodes allowed per window before check-in is paused
var MAX_PIN_FAILS = 5;         // wrong leader PINs allowed per window
var FAIL_WINDOW_SECS = 600;    // 10 minutes

// Fixed columns of the Members sheet. Headers are matched by name (case-insensitive),
// so you can reorder columns or paste your existing sheet. Missing ones are added at the end.
var MEMBER_HEADERS = [
  'Member ID', 'Full Name', 'Age', 'Life Stage', 'Home Address', 'Contact Number',
  'Part of a DGroup?', 'Date placed in D-Group', 'Are you a DGroup Leader?', 'DGroup Leader', 'Wants to Join a DGroup?',
  'Church Affiliations', 'How Did You Hear About Movement', 'Who Invited You', 'Date Registered'
];
var FIRST_TIMER_HEADERS = [
  'Timestamp', 'Member ID', 'Full Name', 'Age', 'Life Stage', 'Home Address',
  'Contact Number', 'Church Affiliations', 'How Did You Hear About Movement', 'Who Invited You',
  'Part of a DGroup?', 'DGroup Leader', 'Wants to Join a DGroup?',
  'Follow-up Status', 'Follow-up Notes'
];

// Header aliases so an existing sheet with slightly different names still works.
var ALIASES = {
  'member id': 'Member ID', 'memberid': 'Member ID', 'id': 'Member ID',
  'full name': 'Full Name', 'name': 'Full Name',
  'age': 'Age',
  'life stage': 'Life Stage',
  'home address': 'Home Address', 'address': 'Home Address',
  'contact number': 'Contact Number', 'contact': 'Contact Number', 'mobile': 'Contact Number',
  'part of a dgroup?': 'Part of a DGroup?',
  'date placed in d-group': 'Date placed in D-Group',
  'are you a dgroup leader?': 'Are you a DGroup Leader?',
  'dgroup leader': 'DGroup Leader',
  'wants to join a dgroup?': 'Wants to Join a DGroup?',
  'church affiliations': 'Church Affiliations',
  'how did you hear about movement': 'How Did You Hear About Movement',
  'how did you heard about movement': 'How Did You Hear About Movement',
  'who invited you': 'Who Invited You', 'who invited you?': 'Who Invited You',
  'date registered': 'Date Registered'
};

/* ============================ ENTRY POINTS ============================ */

function doGet() {
  return json_({ ok: true, service: 'CCF Kawit MoveMent attendance API' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var data = req.data || {};

    // PUBLIC RSVP actions. No passcode on purpose so invited guests can use the link, so they
    // return aggregates only and never list or search RSVPs. Everything else stays protected.
    switch (req.action) {
      case 'rsvpInfo':   return json_(rsvpInfo_());
      case 'rsvpSubmit': return json_(rsvpSubmit_(data));
    }

    // Leader actions are protected by the leader PIN.
    switch (req.action) {
      case 'leaderLogin':       return json_(leaderLogin_(data));
      case 'leaderGetRoster':   return json_(leaderGetRoster_(data));
      case 'leaderCheckIn':     return json_(leaderCheckIn_(data));
      case 'leaderUndoCheckIn': return json_(leaderUndoCheckIn_(data));
      case 'leaderSetPasscode': return json_(leaderSetPasscode_(data));
      case 'leaderChangePin':   return json_(leaderChangePin_(data));
      case 'leaderGetProgram':  return json_(leaderGetProgram_(data));
      case 'leaderSaveProgram': return json_(leaderSaveProgram_(data));
      case 'leaderRsvpList':      return json_(leaderRsvpList_(data));
      case 'leaderRsvpEdit':      return json_(leaderRsvpEdit_(data));
      case 'leaderRsvpAdd':       return json_(leaderRsvpAdd_(data));
      case 'leaderEventSave':     return json_(leaderEventSave_(data));
      case 'leaderEventDuplicate': return json_(leaderEventDuplicate_(data));
      case 'leaderLogDraws':      return json_(leaderLogDraws_(data));
    }

    // Everything else needs the event passcode.
    var denied = checkPasscode_(req.passcode);
    if (denied) return json_(denied);

    switch (req.action) {
      case 'verifyPasscode': return json_({ ok: true });
      case 'searchMembers': return json_(searchMembers_(data));
      case 'registerMember': return json_(registerMember_(data));
      case 'checkIn':        return json_(checkIn_(data));
      case 'undoCheckIn':    return json_(undoCheckIn_(data));
      case 'updateMember':   return json_(updateMember_(data));
      case 'todayStats':     return json_(todayStats_());
      case 'rsvpLookup':     return json_(rsvpLookup_(data));
      default:               return json_({ ok: false, error: 'Unknown action.' });
    }
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'Something went wrong. Please try again.' });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================== SETUP ============================== */

/** Run once from the editor. Safe to re-run: it never deletes data. */
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);

  var m = ss.getSheetByName(MEMBERS) || ss.insertSheet(MEMBERS);
  ensureHeaders_(m, MEMBER_HEADERS);
  m.setFrozenRows(1);
  m.setFrozenColumns(2);
  m.getRange(1, 1, 1, m.getLastColumn()).setFontWeight('bold').setBackground('#17a8bd').setFontColor('#ffffff');

  var f = ss.getSheetByName(FIRST_TIMERS) || ss.insertSheet(FIRST_TIMERS);
  ensureHeaders_(f, FIRST_TIMER_HEADERS);
  f.setFrozenRows(1);
  f.getRange(1, 1, 1, f.getLastColumn()).setFontWeight('bold').setBackground('#17a8bd').setFontColor('#ffffff');
  var statusCol = headerMap_(f)['Follow-up Status'];
  f.getRange(2, statusCol, 1000, 1).setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireValueInList(['To contact', 'Contacted', 'No answer', 'Invited to D-Group', 'Joined D-Group'], true)
      .setAllowInvalid(true).build());

  var p = ss.getSheetByName(PROGRAM_SHEET) || ss.insertSheet(PROGRAM_SHEET);
  setupProgramSheet_(p);

  ensureRsvpSheets_();   // additive: Events + RSVPs tabs (and the first event if none exists)

  var def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(def);

  assignMissingIds();
  safeAlert_('Setup complete. Next: reload this Sheet, open the "MoveMent Admin" menu and choose "Set leader PIN". Then deploy as a Web App.');
}

function safeAlert_(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { console.log(msg); }
}

/** Gives a Member ID to every row that has a name but no ID (e.g. your existing list). */
function assignMissingIds() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = membersSheet_();
    assignMissingIds_(sh, headerMap_(sh));
  } finally { lock.releaseLock(); }
}

/** Caller must hold the script lock. */
function assignMissingIds_(sh, h) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var ids = sh.getRange(2, h['Member ID'], last - 1, 1).getValues();
  var names = sh.getRange(2, h['Full Name'], last - 1, 1).getValues();
  var next = maxIdNumber_(ids) + 1;
  var changed = false;
  for (var i = 0; i < ids.length; i++) {
    if (!ids[i][0] && String(names[i][0]).trim()) { ids[i][0] = formatId_(next++); changed = true; }
  }
  if (changed) sh.getRange(2, h['Member ID'], ids.length, 1).setValues(ids);
}

/* ============================== ACTIONS ============================== */

function searchMembers_(d) {
  var q = clean_(d.query, 60);
  var digits = normalizePhone_(q);
  if (q.length < 3) return { ok: true, results: [] };

  var rows = loadMembers_(false);
  var qTokens = normName_(q).split(' ').filter(Boolean);
  var longEnough = qTokens.some(function (t) { return t.length >= 3; });   // blocks "a a a" style dumps
  var qUpper = q.toUpperCase();
  var out = [];

  rows.list.forEach(function (r) {
    var hit = false;
    if (r.id.toUpperCase() === qUpper) hit = true;
    // Phone search needs the full number so strangers can't browse the list by guessing digits.
    else if (digits.length >= 10 && r.contactDigits === digits) hit = true;
    // Name search: every typed word must be the start of a word in the member's name.
    else if (longEnough && qTokens.every(function (t) {
      return r.nameWords.some(function (w) { return w.indexOf(t) === 0; });
    })) hit = true;
    if (hit) out.push(publicView_(r));
  });
  return { ok: true, results: out.slice(0, 10) };
}

function registerMember_(d) {
  if (d.website) return { ok: false, error: 'Rejected.' };   // honeypot

  var v = validateRegistration_(d);
  if (v) return { ok: false, error: v };

  var phone = normalizePhone_(d.contact);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // A retried request (same rid) gets the original answer instead of creating a second member.
    var rid = clean_(d.rid, 60);
    if (rid) { var prev = cacheGetJson_('rid_' + rid); if (prev) return prev; }

    var rows = loadMembers_(true);

    if (!d.forceNew) {
      var dupes = findDuplicates_(rows.list, v_name_(d), phone);
      if (dupes.length) {
        return { ok: true, status: 'duplicate', matches: dupes.map(publicView_) };
      }
    }

    var sh = rows.sheet;
    var h = headerMap_(sh);
    var id = formatId_(maxIdNumber_(rows.list.map(function (r) { return [r.id]; })) + 1);
    var now = new Date();
    var stamp = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm:ss');

    var rec = {
      'Member ID': id,
      'Full Name': v_name_(d),
      'Age': Number(d.age),
      'Life Stage': clean_(d.lifeStage, 60),
      'Home Address': clean_(d.address, 200),
      'Contact Number': phone,
      'Church Affiliations': clean_(d.church, 120),
      'How Did You Hear About Movement': clean_(d.heard, 120),
      'Who Invited You': clean_(d.invitedBy, 100),
      'Date Registered': stamp
    };
    var dg = dgroupFields_(d);
    rec['Part of a DGroup?'] = dg.part;
    rec['DGroup Leader'] = dg.leader;
    rec['Wants to Join a DGroup?'] = dg.wants;
    var row = new Array(sh.getLastColumn()).fill('');
    Object.keys(rec).forEach(function (k) { if (h[k]) row[h[k] - 1] = rec[k]; });
    sh.appendRow(row);
    var newRowIdx = sh.getLastRow();
    if (h['Contact Number']) sh.getRange(newRowIdx, h['Contact Number']).setNumberFormat('@').setValue(rec['Contact Number']);

    var time = markAttendance_(sh, newRowIdx, now);
    arrivalHook_(id, phone, clampGroup_(d.groupSize));

    var ft = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FIRST_TIMERS);
    var fh = headerMap_(ft);
    var frow = new Array(ft.getLastColumn()).fill('');
    var fvals = {
      'Timestamp': stamp, 'Member ID': id, 'Full Name': rec['Full Name'], 'Age': rec['Age'],
      'Life Stage': rec['Life Stage'], 'Home Address': rec['Home Address'],
      'Contact Number': rec['Contact Number'],
      'Church Affiliations': rec['Church Affiliations'],
      'How Did You Hear About Movement': rec['How Did You Hear About Movement'],
      'Who Invited You': rec['Who Invited You'],
      'Part of a DGroup?': dg.part, 'DGroup Leader': dg.leader, 'Wants to Join a DGroup?': dg.wants,
      'Follow-up Status': 'To contact'
    };
    Object.keys(fvals).forEach(function (k) { if (fh[k]) frow[fh[k] - 1] = fvals[k]; });
    ft.appendRow(frow);
    if (fh['Contact Number']) ft.getRange(ft.getLastRow(), fh['Contact Number']).setNumberFormat('@').setValue(rec['Contact Number']);

    var created = { ok: true, status: 'created', memberId: id, name: rec['Full Name'], time: time, date: displayDate_(now) };
    if (rid) cachePutJson_('rid_' + rid, created, 21600);
    bustCaches_();
    return created;
  } finally { lock.releaseLock(); }
}

function checkIn_(d) {
  var id = clean_(d.memberId, 20).toUpperCase();
  if (!id) return { ok: false, error: 'Missing Member ID.' };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rid = clean_(d.rid, 60);
    if (rid) { var prev = cacheGetJson_('rid_' + rid); if (prev) return prev; }

    var out = checkInCore_(id, clampGroup_(d.groupSize));
    if (out.ok && out.status === 'checked-in') {
      out.undoToken = issueUndoToken_(out.memberId);
      bustCaches_();
    }
    // Gaps in the record: hand back a short-lived token so this device can fill them in (see updateMember_).
    if (out.ok && out.missing && out.missing.length) out.updateToken = issueUpdateToken_(out.memberId);
    if (rid && out.ok) cachePutJson_('rid_' + rid, out, 21600);
    return out;
  } finally { lock.releaseLock(); }
}

/** Marks one member present today. Caller must hold the script lock. */
function checkInCore_(id, groupSize) {
  var rows = loadMembers_(true);
  var rec = rows.list.filter(function (r) { return r.id.toUpperCase() === id; })[0];
  if (!rec) return { ok: false, error: 'Member not found.' };

  var sh = rows.sheet;
  var now = new Date();
  var col = ensureDateColumn_(sh, todayKey_());
  var existing = sh.getRange(rec.row, col).getDisplayValue();
  if (String(existing).trim()) {
    arrivalHook_(rec.id, rec.contactDigits, groupSize);
    return { ok: true, status: 'already', name: rec.name, memberId: rec.id, time: String(existing).trim(), date: displayDate_(now), missing: missingFields_(rec) };
  }
  var time = markAttendance_(sh, rec.row, now);
  arrivalHook_(rec.id, rec.contactDigits, groupSize);
  return { ok: true, status: 'checked-in', name: rec.name, memberId: rec.id, time: time, date: displayDate_(now), missing: missingFields_(rec) };
}

/** Clears today's attendance cell for one member. Caller must hold the script lock. */
function undoCore_(id) {
  var rows = loadMembers_(true);
  var rec = rows.list.filter(function (r) { return r.id.toUpperCase() === id; })[0];
  if (!rec) return { ok: false, error: 'Member not found.' };
  var col = findDateColumn_(rows.sheet, todayKey_());
  if (!col || !String(rows.sheet.getRange(rec.row, col).getDisplayValue()).trim()) {
    return { ok: true, status: 'not-checked-in', name: rec.name, memberId: rec.id };
  }
  rows.sheet.getRange(rec.row, col).clearContent();
  try { clearArrival_(rec.id, rec.contactDigits); } catch (e) { /* RSVP tab missing: nothing to clear */ }
  return { ok: true, status: 'undone', name: rec.name, memberId: rec.id };
}

/** Attendee undo: only works with the one-time token handed out by a check-in in the last 2 minutes. */
function undoCheckIn_(d) {
  var token = clean_(d.token, 60);
  var id = token ? CacheService.getScriptCache().get('undo_' + token) : '';
  if (!id) return { ok: false, error: 'Undo is no longer available. Ask a leader if this was a mistake.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var out = undoCore_(id);
    CacheService.getScriptCache().remove('undo_' + token);
    bustCaches_();
    return out;
  } finally { lock.releaseLock(); }
}

function issueUndoToken_(memberId) {
  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('undo_' + token, memberId, 120);
  return token;
}

/* ============================ PROFILE COMPLETION ============================
 * After a check-in, a member whose record has gaps is asked to fill them in (the website shows a short
 * form). Rules, so this can never be used to tamper with records:
 *  - it needs the one-time-style token that the check-in itself returned (15 minutes, tied to that Member ID);
 *  - it only writes fields that are actually missing. Anything already on file is never changed here.
 * Required details match first-time registration: age, life stage, address, mobile, DGroup answer
 * (plus the leader's name when "Yes", unless the person is flagged as a DGroup leader; plus "would you like
 * to join one" when "No").
 */
var UPDATE_TOKEN_SECS = 900;
var UPDATE_COLS_ = {
  age: 'Age', lifeStage: 'Life Stage', address: 'Home Address', contact: 'Contact Number',
  dgroup: 'Part of a DGroup?', dgroupLeader: 'DGroup Leader', wantsDgroup: 'Wants to Join a DGroup?'
};

function issueUpdateToken_(memberId) {
  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('upd_' + token, memberId, UPDATE_TOKEN_SECS);
  return token;
}

/** 'yes'/'YES'/'Y' to 'Yes', 'no'/'N' to 'No', anything else to ''. */
function ynValue_(v) {
  v = String(v == null ? '' : v).trim().toLowerCase();
  return (v === 'yes' || v === 'y') ? 'Yes' : ((v === 'no' || v === 'n') ? 'No' : '');
}

/**
 * Which required details are missing for a member record (as built by readMembers_).
 * partOverride lets updateMember_ ask "what else is needed if they answer Yes / No right now?".
 */
function missingFields_(rec, partOverride) {
  var out = [];
  var age = Number(rec.age);
  if (!(isFinite(age) && age >= 1 && age <= 120)) out.push('age');
  if (!String(rec.lifeStage == null ? '' : rec.lifeStage).trim()) out.push('lifeStage');
  if (!String(rec.address == null ? '' : rec.address).trim()) out.push('address');
  if (!isValidMobile_(rec.contactDigits)) out.push('contact');
  var rawPart = String(rec.dgroup == null ? '' : rec.dgroup).trim();
  var have = ynValue_(rawPart);
  var answered = rawPart !== '';          // free text such as "nextgen" counts as an answer and is never overwritten
  var part = have || (answered ? '' : partOverride) || '';
  if (!answered) out.push('dgroup');
  if (part === 'Yes') {
    var named = String(rec.dgroupLeader == null ? '' : rec.dgroupLeader).trim();
    if (!named && ynValue_(rec.isLeader) !== 'Yes') out.push('dgroupLeader');   // a DGroup leader has no leader above them to name
  } else if (part === 'No') {
    if (!ynValue_(rec.wants)) out.push('wantsDgroup');
  }
  return out;
}

function updateMember_(d) {
  var token = clean_(d.token, 60);
  var id = token ? CacheService.getScriptCache().get('upd_' + token) : '';
  if (!id) return { ok: false, error: 'This has timed out. Please check in again to update your details.' };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rows = loadMembers_(true);
    var rec = rows.list.filter(function (r) { return r.id.toUpperCase() === String(id).toUpperCase(); })[0];
    if (!rec) return { ok: false, error: 'Member not found.' };

    var need = missingFields_(rec, ynValue_(d.dgroup));
    var has = function (k) { return need.indexOf(k) >= 0; };
    var set = {};

    if (has('age') && String(d.age == null ? '' : d.age).trim() !== '') {
      var a = Number(d.age);
      if (!isFinite(a) || a < 1 || a > 120 || Math.floor(a) !== a) return { ok: false, error: 'Please enter a valid age.' };
      set.age = a;
    }
    if (has('lifeStage') && clean_(d.lifeStage, 60)) set.lifeStage = clean_(d.lifeStage, 60);
    if (has('address') && clean_(d.address, 200)) set.address = clean_(d.address, 200);
    if (has('contact') && String(d.contact == null ? '' : d.contact).trim() !== '') {
      var p = normalizePhone_(d.contact);
      if (!isValidMobile_(p)) return { ok: false, error: 'Please enter a valid mobile number, e.g. 09171234567.' };
      set.contact = p;
    }
    if (has('dgroup') && ynValue_(d.dgroup)) set.dgroup = ynValue_(d.dgroup);
    if (has('dgroupLeader') && clean_(d.dgroupLeader, 100).length >= 2) set.dgroupLeader = clean_(d.dgroupLeader, 100);
    if (has('wantsDgroup') && ynValue_(d.wantsDgroup)) set.wantsDgroup = ynValue_(d.wantsDgroup);

    var keys = Object.keys(set);
    if (!keys.length) return { ok: false, error: 'Please fill in at least one of the details, or choose Not now.' };

    var sh = rows.sheet;
    var h = headerMap_(sh);
    keys.forEach(function (k) {
      var cell = sh.getRange(rec.row, h[UPDATE_COLS_[k]]);
      if (k === 'contact') cell.setNumberFormat('@');
      cell.setValue(set[k]);
    });
    bustCaches_();

    var merged = {
      age: set.age !== undefined ? set.age : rec.age,
      lifeStage: set.lifeStage || rec.lifeStage, address: set.address || rec.address,
      contactDigits: set.contact || rec.contactDigits,
      dgroup: set.dgroup || rec.dgroup, dgroupLeader: set.dgroupLeader || rec.dgroupLeader,
      isLeader: rec.isLeader, wants: set.wantsDgroup || rec.wants
    };
    return { ok: true, saved: keys, stillMissing: missingFields_(merged) };
  } finally { lock.releaseLock(); }
}

function leaderCheckIn_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var id = clean_(d.memberId, 20).toUpperCase();
  if (!id) return { ok: false, error: 'Missing Member ID.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var out = checkInCore_(id);
    bustCaches_();
    return out;
  } finally { lock.releaseLock(); }
}

function leaderUndoCheckIn_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var id = clean_(d.memberId, 20).toUpperCase();
  if (!id) return { ok: false, error: 'Missing Member ID.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var out = undoCore_(id);
    bustCaches_();
    return out;
  } finally { lock.releaseLock(); }
}

/** Home-screen counter and the last few check-ins (first name + last initial only). Cached 10s. */
function todayStats_() {
  var hit = cacheGetJson_('today_v1');
  if (hit) return hit;
  var rows = loadMembers_(false);
  var present = rows.list.filter(function (r) { return r.checkedToday; });
  present.sort(function (a, b) { return timeToMinutes_(b.timeToday) - timeToMinutes_(a.timeToday); });
  var out = {
    ok: true,
    checkedInToday: present.length,
    recent: present.slice(0, 5).map(function (r) { return { name: shortName_(r.name), time: r.timeToday }; })
  };
  cachePutJson_('today_v1', out, 10);
  return out;
}

function shortName_(name) {
  var p = String(name).trim().split(/\s+/);
  return p.length > 1 ? p[0] + ' ' + p[p.length - 1].charAt(0).toUpperCase() + '.' : p[0];
}

/** "09:42 AM" (or 24h "14:05") to minutes since midnight. */
function timeToMinutes_(s) {
  var m = String(s).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return 0;
  var h = m[3] ? Number(m[1]) % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0) : Number(m[1]);
  return h * 60 + Number(m[2]);
}

/* ---------- Tiny JSON cache helpers ---------- */

function cacheGetJson_(key) {
  try { var v = CacheService.getScriptCache().get(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
function cachePutJson_(key, obj, secs) {
  try { CacheService.getScriptCache().put(key, JSON.stringify(obj), secs); } catch (e) { /* too big or cache down: skip */ }
}
/** Call after any attendance change so the next read is fresh. */
function bustCaches_() {
  try { CacheService.getScriptCache().removeAll(['today_v1', 'roster_v2']); } catch (e) {}
}

/* ============================== HELPERS ============================== */

function validateRegistration_(d) {
  var name = v_name_(d);
  if (name.length < 3 || name.indexOf(' ') === -1) return 'Please enter your full name (first and last).';
  var age = Number(d.age);
  if (!isFinite(age) || age < 1 || age > 120) return 'Please enter a valid age.';
  if (!clean_(d.lifeStage, 60)) return 'Please choose your life stage.';
  if (!clean_(d.address, 200)) return 'Please enter your address.';
  if (!isValidMobile_(normalizePhone_(d.contact))) return 'Please enter a valid mobile number, e.g. 09171234567.';
  if (!d.consent) return 'Consent is required to register.';
  return null;
}

function v_name_(d) { return clean_(d.fullName, 100); }

/**
 * Optional DGroup answers from first-time registration. Anything unexpected becomes blank.
 *  - part:   'Yes' | 'No' | ''
 *  - leader: the DGroup leader's name, kept only when part is 'Yes'
 *  - wants:  'Yes' | 'No' | '' (would they like to join one), kept only when part is 'No'
 */
function dgroupFields_(d) {
  var yn = function (v) { v = String(v == null ? '' : v).trim().toLowerCase(); return v === 'yes' ? 'Yes' : (v === 'no' ? 'No' : ''); };
  var part = yn(d.dgroup);
  return {
    part: part,
    leader: part === 'Yes' ? clean_(d.dgroupLeader, 100) : '',
    wants: part === 'No' ? yn(d.wantsDgroup) : ''
  };
}

function findDuplicates_(list, name, digits) {
  var key = tokenKey_(name);
  return list.filter(function (r) {
    if (tokenKey_(r.name) === key) return true;
    if (digits && digits.length >= 7 && r.contactDigits === digits) return true;
    return false;
  }).slice(0, 5);
}

function publicView_(r) {
  return {
    memberId: r.id, name: r.name, age: r.age, lifeStage: r.lifeStage,
    maskedContact: maskContact_(r.contactDigits), checkedInToday: !!r.checkedToday,
    checkedInTime: r.checkedToday ? String(r.timeToday || '') : ''
  };
}

/** Shows only the last 4 digits, e.g. 09*****4567. */
function maskContact_(digits) {
  if (!digits || digits.length < 7) return '';
  return '09*****' + digits.slice(-4);
}

function membersSheet_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MEMBERS);
  if (!sh) throw new Error('Run setupSheets() first.');
  return sh;
}

/**
 * Reads all members (and who is already checked in today).
 * Rows that have a name but no Member ID get one assigned.
 * @param {boolean} locked true if the caller already holds the script lock.
 */
function loadMembers_(locked) {
  var sh = membersSheet_();
  var h = headerMap_(sh);
  var out = readMembers_(sh, h);
  if (out.missing) {
    var lock = LockService.getScriptLock();
    if (!locked) lock.waitLock(30000);
    try { assignMissingIds_(sh, h); } finally { if (!locked) lock.releaseLock(); }
    out = readMembers_(sh, h);
  }
  return out;
}

function readMembers_(sh, h) {
  var last = sh.getLastRow();
  var list = [];
  var missing = false;
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    var todayCol = findDateColumn_(sh, todayKey_());
    var today = todayCol ? sh.getRange(2, todayCol, last - 1, 1).getDisplayValues() : null;
    vals.forEach(function (r, i) {
      var name = String(r[h['Full Name'] - 1] || '').trim();
      if (!name) return;
      var id = String(r[h['Member ID'] - 1] || '').trim();
      if (!id) missing = true;
      list.push({
        row: i + 2, id: id, name: name, nameWords: normName_(name).split(' '),
        age: r[h['Age'] - 1], lifeStage: r[h['Life Stage'] - 1],
        address: r[h['Home Address'] - 1],
        dgroup: r[h['Part of a DGroup?'] - 1], dgroupLeader: r[h['DGroup Leader'] - 1],
        isLeader: r[h['Are you a DGroup Leader?'] - 1], wants: r[h['Wants to Join a DGroup?'] - 1],
        contactDigits: normalizePhone_(r[h['Contact Number'] - 1]),
        checkedToday: today ? !!String(today[i][0]).trim() : false,
        timeToday: today ? String(today[i][0]).trim() : ''
      });
    });
  }
  return { sheet: sh, list: list, missing: missing };
}

/** Returns {headerName: columnNumber}. Adds any missing known headers at the end. */
function headerMap_(sh) {
  var isFirstTimers = sh.getName() === FIRST_TIMERS;
  ensureHeaders_(sh, isFirstTimers ? FIRST_TIMER_HEADERS : MEMBER_HEADERS);
  var width = sh.getLastColumn();
  var heads = sh.getRange(1, 1, 1, width).getDisplayValues()[0];
  var map = {};
  heads.forEach(function (t, i) {
    var key = String(t).trim().toLowerCase();
    var canon = ALIASES[key] || String(t).trim();
    if (canon && !map[canon]) map[canon] = i + 1;
  });
  return map;
}

function ensureHeaders_(sh, wanted) {
  var width = Math.max(sh.getLastColumn(), 1);
  var heads = sh.getLastRow() ? sh.getRange(1, 1, 1, width).getDisplayValues()[0] : [];
  var have = {};
  heads.forEach(function (t) {
    var key = String(t).trim().toLowerCase();
    have[ALIASES[key] || String(t).trim()] = true;
  });
  var col = sh.getLastRow() ? sh.getLastColumn() : 0;
  wanted.forEach(function (name) {
    if (!have[name]) { col++; sh.getRange(1, col).setValue(name).setFontWeight('bold'); }
  });
}

/* ---------- Date columns (one per event date) ---------- */

function todayKey_() { return Utilities.formatDate(new Date(), TZ, 'dd-MMM-yyyy').toUpperCase(); }
function displayDate_(d) { return Utilities.formatDate(d, TZ, 'EEEE, MMMM d, yyyy'); }

/** Normalises "19-SEPT-2026", "19-Sep-2026" or a real Date into "19-SEP-2026". */
function dateKey_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) {
    return Utilities.formatDate(v, TZ, 'dd-MMM-yyyy').toUpperCase();
  }
  var m = String(v).trim().toUpperCase().match(/^(\d{1,2})[-\/ ]([A-Z]{3,9})[-\/ ,]+(\d{4})$/);
  if (!m) return null;
  return ('0' + m[1]).slice(-2) + '-' + m[2].slice(0, 3) + '-' + m[3];
}

function findDateColumn_(sh, key) {
  var width = sh.getLastColumn();
  var heads = sh.getRange(1, 1, 1, width).getValues()[0];
  for (var i = 0; i < heads.length; i++) if (dateKey_(heads[i]) === key) return i + 1;
  return 0;
}

function ensureDateColumn_(sh, key) {
  var col = findDateColumn_(sh, key);
  if (col) return col;
  col = sh.getLastColumn() + 1;
  var c = sh.getRange(1, col);
  c.setNumberFormat('@').setValue(key).setFontWeight('bold').setBackground('#17a8bd').setFontColor('#ffffff').setHorizontalAlignment('center');
  return col;
}

function markAttendance_(sh, row, now) {
  var col = ensureDateColumn_(sh, todayKey_());
  var time = Utilities.formatDate(now, TZ, 'hh:mm a');
  sh.getRange(row, col).setNumberFormat('@').setValue(time).setHorizontalAlignment('center');
  return time;
}

/* ---------- Small utilities ---------- */

function clean_(s, max) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;      // block spreadsheet formula injection
  return s.slice(0, max || 100);
}
function cleanDigits_(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
/** Turns 09171234567, +639171234567, 639171234567 or 9171234567 into 09171234567. */
function normalizePhone_(s) {
  var d = cleanDigits_(s);
  if (d.length === 12 && d.indexOf('63') === 0) return '0' + d.slice(2);
  if (d.length === 10 && d.charAt(0) === '9') return '0' + d;
  return d;
}
function isValidMobile_(p) { return /^09\d{9}$/.test(p); }
function normName_(s) { return String(s).toLowerCase().replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim(); }
function tokenKey_(s) { return normName_(s).split(' ').filter(Boolean).sort().join(' '); }
function formatId_(n) { return ID_PREFIX + ('0000' + n).slice(-4); }
function maxIdNumber_(idRows) {
  var max = 0;
  idRows.forEach(function (r) {
    var m = String(r[0]).match(/(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return max;
}

/* ============================== SECURITY ==============================
 * Two secrets live in Script Properties (private to people who can edit this script).
 * They are NOT in the Sheet and NOT in the website files.
 *   EVENT_PASSCODE   What attendees type once on the website. Core leaders can change it
 *                    from the website using the leader PIN.
 *   LEADER_PIN_HASH  Salted SHA-256 of the leader PIN (the PIN itself is never stored).
 * Wrong guesses are counted in the script cache, so the passcode and PIN can't be brute-forced.
 */

function props_() { return PropertiesService.getScriptProperties(); }

function failCount_(key) { return Number(CacheService.getScriptCache().get(key) || 0); }
function addFail_(key) { CacheService.getScriptCache().put(key, String(failCount_(key) + 1), FAIL_WINDOW_SECS); }

function normPass_(s) { return String(s == null ? '' : s).trim().toUpperCase(); }
function validPasscode_(s) { return /^[A-Za-z0-9]{5,12}$/.test(s); }

/** Returns null if the passcode is right, otherwise an error response object. */
function checkPasscode_(code) {
  var stored = props_().getProperty('EVENT_PASSCODE');
  if (!stored) return { ok: false, code: 'SETUP', error: 'Check-in is not set up yet. A leader needs to set the passcode first.' };
  if (failCount_('f_pass') >= MAX_PASS_FAILS) {
    return { ok: false, code: 'LOCKED', error: 'Too many wrong attempts. Please wait a few minutes, or ask a team member.' };
  }
  if (!normPass_(code)) return { ok: false, code: 'AUTH', error: 'Please enter the passcode.' };
  if (normPass_(code) !== normPass_(stored)) {
    addFail_('f_pass');
    return { ok: false, code: 'AUTH', error: 'That passcode is not correct.' };
  }
  return null;
}

function hashPin_(pin) {
  var salt = props_().getProperty('LEADER_PIN_SALT') || '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pin, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function storePin_(pin) {
  props_().setProperty('LEADER_PIN_SALT', Utilities.getUuid());
  props_().setProperty('LEADER_PIN_HASH', hashPin_(pin));
}

function storePasscode_(code) {
  props_().setProperty('EVENT_PASSCODE', code);
  props_().setProperty('PASSCODE_UPDATED', Utilities.formatDate(new Date(), TZ, 'MMM d, yyyy h:mm a'));
}

function generatePasscode_() {
  var n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16);
  return String(100000 + (n % 900000));
}

/** Returns null if the leader PIN is right, otherwise an error response object. */
function checkPin_(pin) {
  var hash = props_().getProperty('LEADER_PIN_HASH');
  if (!hash) return { ok: false, code: 'SETUP', error: 'The leader PIN is not set yet. Open the Google Sheet, then MoveMent Admin, then Set leader PIN.' };
  if (failCount_('f_pin') >= MAX_PIN_FAILS) {
    return { ok: false, code: 'LOCKED', error: 'Too many wrong PIN attempts. Try again in 10 minutes.' };
  }
  if (!pin || hashPin_(String(pin)) !== hash) {
    addFail_('f_pin');
    return { ok: false, code: 'PIN', error: 'Wrong leader PIN.' };
  }
  return null;
}

function leaderLogin_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var stats = computeStats_();
  var prog = getSavedProgram_();
  return {
    ok: true,
    passcode: props_().getProperty('EVENT_PASSCODE') || '',
    updated: props_().getProperty('PASSCODE_UPDATED') || '',
    stats: stats,
    program: prog
  };
}

function computeStats_() {
  try {
    var rows = loadMembers_(false);
    var totalMembers = rows.list.length;
    var checkedInToday = 0;
    rows.list.forEach(function (r) { if (r.checkedToday) checkedInToday++; });
    var ft = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FIRST_TIMERS);
    var totalFirstTimers = ft ? Math.max(0, ft.getLastRow() - 1) : 0;
    return { totalMembers: totalMembers, checkedInToday: checkedInToday, firstTimers: totalFirstTimers };
  } catch (e) {
    return { totalMembers: 0, checkedInToday: 0, firstTimers: 0 };
  }
}

var MONTHS_ = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

/** "29-AUG-2026" to a sortable number (YYYYMMDD). */
function dateKeyToNum_(key) {
  var m = String(key).match(/^(\d{2})-([A-Z]{3})-(\d{4})$/);
  if (!m || MONTHS_[m[2]] == null) return 0;
  return Number(m[3]) * 10000 + (MONTHS_[m[2]] + 1) * 100 + Number(m[1]);
}

/**
 * Live attendance sheet for leaders. Protected by the leader PIN. Mobile numbers are masked.
 * Per member: today's time, first-timer flag, total visits, how many recent events in a row
 * they missed, and follow-up status. Also returns attendance counts for the last 8 event dates.
 * The result is cached for 5 seconds so several leaders watching at once do not re-read the Sheet.
 */
function leaderGetRoster_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var hit = cacheGetJson_('roster_v2');
  if (hit) return hit;

  var rows = loadMembers_(false);
  var sh = rows.sheet;
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();

  // Event date columns, oldest to newest.
  var dateCols = [];
  if (lastRow >= 1) {
    sh.getRange(1, 1, 1, lastCol).getValues()[0].forEach(function (v, i) {
      var k = dateKey_(v);
      if (k) dateCols.push({ key: k, col: i, num: dateKeyToNum_(k) });
    });
    dateCols.sort(function (a, b) { return a.num - b.num; });
  }
  var grid = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues() : [];
  var today = todayKey_();
  var pastCols = dateCols.filter(function (c) { return c.key !== today; });

  // First-timers and their follow-up status.
  var firstInfo = {};
  var wantsDg = {};
  var ft = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FIRST_TIMERS);
  if (ft && ft.getLastRow() >= 2) {
    var fh = headerMap_(ft);
    var fvals = ft.getRange(2, 1, ft.getLastRow() - 1, ft.getLastColumn()).getValues();
    fvals.forEach(function (r) {
      var id = String(r[fh['Member ID'] - 1]).trim().toUpperCase();
      if (!id) return;
      var st = String(r[fh['Follow-up Status'] - 1] || '').trim();
      firstInfo[id] = st;
      // Asked to join a DGroup and nobody has placed them in one yet.
      if (String(r[fh['Wants to Join a DGroup?'] - 1] || '').trim() === 'Yes' && st !== 'Joined D-Group') wantsDg[id] = true;
    });
  }

  var checked = 0, firsts = 0;
  var members = rows.list.map(function (r) {
    var line = grid[r.row - 2] || [];
    var visits = 0;
    dateCols.forEach(function (c) { if (String(line[c.col] || '').trim()) visits++; });
    var missed = 0;
    for (var i = pastCols.length - 1; i >= 0; i--) {
      if (String(line[pastCols[i].col] || '').trim()) break;
      missed++;
    }
    var key = r.id.toUpperCase();
    var first = Object.prototype.hasOwnProperty.call(firstInfo, key);
    var status = first ? firstInfo[key] : '';
    if (r.checkedToday) checked++;
    if (first) firsts++;
    return {
      id: r.id, name: r.name, age: r.age, lifeStage: r.lifeStage, contact: maskContact_(r.contactDigits),
      checkedIn: !!r.checkedToday, time: r.timeToday, first: first,
      visits: visits, missed: pastCols.length >= 3 ? missed : 0,
      status: status,
      wantsDgroup: !!wantsDg[key],
      followUp: (first && (status === '' || status === 'To contact' || status === 'No answer')) || (pastCols.length >= 3 && missed >= 3 && visits > 0)
    };
  });

  var history = dateCols.slice(-8).map(function (c) {
    var n = 0;
    grid.forEach(function (line) { if (String(line[c.col] || '').trim()) n++; });
    return { date: c.key, count: n };
  });

  var out = {
    ok: true,
    date: displayDate_(new Date()),
    stats: { totalMembers: members.length, checkedInToday: checked, firstTimers: firsts },
    history: history,
    members: members
  };
  cachePutJson_('roster_v2', out, 5);
  return out;
}

function getSavedProgram_() {
  var raw = props_().getProperty('CURRENT_PROGRAM_JSON');
  if (raw) {
    try { return JSON.parse(raw); } catch (e) {}
  }
  return null;
}

function leaderGetProgram_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  return { ok: true, program: getSavedProgram_(), stats: computeStats_() };
}

// Custom programme: every row is typed by the leader. Mirrors CU_MAX / CU_LIMITS in app.js.
var CU_MAX_ = 40;
var CU_LIMITS_ = { t: 40, a: 160, i: 120, d: 200 };
var PROG_MAX_BYTES_ = 9000;   // an Apps Script property value holds about 9 KB

function cleanCustomRows_(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, CU_MAX_).map(function (r) {
    r = r || {};
    var o = {};
    Object.keys(CU_LIMITS_).forEach(function (k) {
      o[k] = String(r[k] == null ? '' : r[k]).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CU_LIMITS_[k]);
    });
    return o;
  });
}
function byteLen_(s) {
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
function customSchedule_(p) {
  return cleanCustomRows_(p.customRows)
    .filter(function (r) { return r.t || r.a || r.i || r.d; })
    .map(function (r) {
      // Sheet only: a leading = + - @ would be read as a formula, so keep it as text.
      return [r.t, r.a, r.i, r.d].map(function (v) { return /^[=+\-@]/.test(v) ? "'" + v : v; });
    });
}

function leaderSaveProgram_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var prog = d.program || {};
  if (prog.customRows !== undefined) prog.customRows = cleanCustomRows_(prog.customRows);
  var json = JSON.stringify(prog);
  if (byteLen_(json) > PROG_MAX_BYTES_) {
    return { ok: false, error: 'The programme is too long to save. Shorten or remove some custom rows.' };
  }
  props_().setProperty('CURRENT_PROGRAM_JSON', json);
  props_().setProperty('PROGRAM_UPDATED', Utilities.formatDate(new Date(), TZ, 'MMM d, yyyy h:mm a'));

  // Update the Program sheet with the formatted rundown
  try {
    syncProgramToSheet_(prog);
  } catch (e) {
    console.error('Error syncing program to sheet: ' + e);
  }

  return { ok: true, updated: props_().getProperty('PROGRAM_UPDATED'), program: prog };
}

function setupProgramSheet_(sh) {
  sh.clear();
  sh.setFrozenColumns(0);   // Sheets refuses to merge cells that span a frozen and a non-frozen column (A1:D1 below)
  sh.setFrozenRows(5);
  sh.getRange('A1:D1').merge().setValue("MEN'S GATHERING PROGRAMME").setFontWeight('bold').setFontSize(16).setBackground('#1F3864').setFontColor('#FFFFFF').setHorizontalAlignment('center');
  sh.getRange('A2:D2').merge().setValue("CCF KAWIT MOVEMEN-T").setFontSize(11).setBackground('#2E75B6').setFontColor('#FFFFFF').setHorizontalAlignment('center');
  sh.getRange('A3:D3').merge().setValue("").setFontSize(10).setBackground('#DCE6F1').setFontColor('#1F3864').setHorizontalAlignment('center');
  sh.getRange('A4:D4').merge().setValue("").setFontSize(10).setBackground('#DCE6F1').setFontColor('#1F3864').setHorizontalAlignment('center');
  var heads = ['TIME', 'ACTIVITY', 'PERSON IN-CHARGE', 'MEMBERS / DETAILS'];
  sh.getRange(5, 1, 1, 4).setValues([heads]).setFontWeight('bold').setBackground('#1F3864').setFontColor('#FFFFFF');
  sh.setColumnWidth(1, 140);
  sh.setColumnWidth(2, 240);
  sh.setColumnWidth(3, 200);
  sh.setColumnWidth(4, 300);
}

function syncProgramToSheet_(p) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(PROGRAM_SHEET) || ss.insertSheet(PROGRAM_SHEET);
  setupProgramSheet_(sh);

  var xmas = p.progType === 'christmas';
  var custom = p.progType === 'custom';
  var eventName = xmas ? "CHRISTMAS PARTY" : custom ? "PROGRAMME" : "MEN'S GATHERING";
  var topic = p.topic || eventName;
  var venue = p.venue ? " | " + p.venue : "";
  var dateStr = p.eventDate ? " | " + p.eventDate : "";
  var hosts = "PROGRAMME HOSTS: " + (p.host1 || "—") + (p.host2 ? " & " + p.host2 : "");
  var speaker = p.icSpeaker ? "Speaker: " + p.icSpeaker : "";

  sh.getRange('A1').setValue(topic.toUpperCase());
  sh.getRange('A2').setValue(speaker ? speaker : "CCF KAWIT MOVEMEN-T");
  sh.getRange('A3').setValue(eventName + venue + dateStr);
  sh.getRange('A4').setValue(hosts);

  // Build the rundown rows based on the Movement Program Template
  var singers = [p.singer1, p.singer2, p.singer3, p.singer4, p.singer5].filter(Boolean).join(' · ');
  var bandParts = [];
  if (p.bandDrums) bandParts.push('Drums – ' + p.bandDrums);
  if (p.bandBass) bandParts.push('Bass – ' + p.bandBass);
  if (p.bandGuitar) bandParts.push('Guitar – ' + p.bandGuitar);
  if (p.bandKeys) bandParts.push('Keys – ' + p.bandKeys);
  if (p.bandAux) bandParts.push('Aux – ' + p.bandAux);
  var bandStr = bandParts.join(' · ');

  var prodParts = [];
  if (p.prodMedia) prodParts.push('Media: ' + p.prodMedia);
  if (p.prodMixer) prodParts.push('Mixer: ' + p.prodMixer);
  if (p.prodLights) prodParts.push('Lights: ' + p.prodLights);
  var prodStr = prodParts.join('\n');

  var preFellParts = [];
  if (p.mbrPreFellowship1) preFellParts.push('1. ' + p.mbrPreFellowship1);
  if (p.mbrPreFellowship2) preFellParts.push('2. ' + p.mbrPreFellowship2);

  var iceParts = [];
  if (p.mbrIceBreaker1) iceParts.push('1. ' + p.mbrIceBreaker1);
  if (p.mbrIceBreaker2) iceParts.push('2. ' + p.mbrIceBreaker2);

  var worshipLead = p.icPraiseWorship || p.icWorship || 'EXALT MOVEMENT';
  var hostStr = (p.host1 || 'HOSTS') + (p.host2 ? ' / ' + p.host2 : '');

  var schedule = [
    ["7:00 – 8:00 AM\n(60 min)", "Volunteer's Huddle & Devotion\n(Dawn Watch / Morning Prayer)", p.icHuddle || "", p.mbrHuddle || ""],
    ["8:00 – 8:30 AM\n(30 min)", "Live Production Setup\n(Media · Mixer · Lights)", p.icProduction || "", prodStr],
    ["8:00 – 8:30 AM", "Worship Team Practice\n(EXALT MOVEMENT)", p.icWorship || "", (singers ? "Singers: " + singers + "\n" : "") + (bandStr ? "Band: " + bandStr : "")],
    ["8:00 – 8:30 AM", "Logistics Preparation", p.icLogistics || "", p.mbrLogistics || ""],
    ["8:30 – 9:00 AM\n(30 min)", "Registration", p.icRegistration || "", p.mbrRegistration || ""],
    ["8:30 – 9:00 AM", "Ushering", p.icUshering || "", p.mbrUshering || ""],
    ["9:00 – 9:15 AM\n(15 min)", "Pre-Fellowship\n(Guide Questions)", p.icPreFellowship || "", preFellParts.join('\n')],
    ["9:15 – 9:35 AM\n(20 min)", "Ice Breaker / Games", p.icIceBreaker || "", iceParts.join('\n')],
    ["9:15 – 9:35 AM", "Food Preparation", p.icFood || "", p.mbrFood || ""],
    ["9:35 – 9:50 AM\n(15 min)", "Praise & Worship\n(EXALT MOVEMENT)", worshipLead, "Team: EXALT MOVEMENT"],
    ["9:35 – 9:50 AM", "Opening Prayer", p.icOpeningPrayer || "", p.mbrOpeningPrayer || ""],
    ["9:50 – 10:30 AM\n(40 min)", "Message" + (p.topic ? " — " + p.topic : ""), p.icSpeaker || "", ""],
    ["10:30 – 11:00 AM\n(30 min)", "Breakout Session\n(Groups of 4) & Snacks", p.icBreakout || "CORE TEAM", ""],
    ["11:00 – 11:30 AM\n(30 min)", "Open Forum / Q&A", hostStr + " / CORE TEAM", ""],
    ["11:30 – 11:40 AM\n(10 min)", "Birthday & First-Timer Appreciation\nAnnouncements, Group Photo & Closing Prayer", hostStr, ""],
    ["11:40 AM onwards", "Post-Fellowship\nCore Team & Volunteers Planning Meeting", p.icPostFellowship || "", ""]
  ];
  // Christmas Party: the fixed run-through replaces the standard rows.
  if (xmas) schedule = christmasSchedule_(p);
  // Custom: exactly the rows the leader typed.
  if (custom) schedule = customSchedule_(p);
  if (!schedule.length) return;

  var rowStart = 6;
  sh.getRange(rowStart, 1, schedule.length, 4).setNumberFormat('@'); // keep typed text as text (no auto time or formula conversion)
  sh.getRange(rowStart, 1, schedule.length, 4).setValues(schedule);
  sh.getRange(rowStart, 1, schedule.length, 4).setVerticalAlignment('center').setWrap(true);

  // Apply alternate striping
  for (var i = 0; i < schedule.length; i++) {
    var bg = (i % 2 === 0) ? '#FFFFFF' : '#F3F8FF';
    sh.getRange(rowStart + i, 1, 1, 4).setBackground(bg);
  }
}

// Christmas Party (Dec 19): a FIXED run-through. Time and activity never change; the leader only
// types who is in charge (fields xc0..xc15). Row = [time, activity, lead pattern, lead if nothing typed].
// {x} = what the leader typed, {h} = the hosts. A null pattern takes the lead from the Message Speaker.
// Mirrors XMAS_ROWS in app.js, keep the two the same.
var XMAS_ROWS_ = [
  ['7:45–8:00 AM', 'Volunteers’ Huddle, Prayer & Final Briefing', '{x}', 'TBA'],
  ['8:00–8:40 AM', 'Hall, sound, lighting, decorations, and PotBless area setup', 'Media, Logistics & PotBless Teams; {x}', 'Media, Logistics & PotBless Teams'],
  ['8:30–8:45 AM', 'Worship team sound check', '{x} / EXALT MOVEMENT', 'EXALT MOVEMENT'],
  ['8:45–9:00 AM', 'Registration, team-color sticker distribution, and PotBless drop-off', '{x} & PotBless Team', 'PotBless Team'],
  ['9:00–9:05 AM', 'Welcome, program overview, and opening prayer', '{h} / {x}', '{h}'],
  ['9:05–9:30 AM', 'Christmas Connections — mingle-and-meet icebreaker', '{x} / Games Team', 'Games Team'],
  ['9:30–9:40 AM', 'Christmas Praise & Worship', '{x} / EXALT MOVEMENT', 'EXALT MOVEMENT'],
  ['9:40–9:55 AM', 'Short Christmas Message', null, 'TBA'],
  ['9:55–10:20 AM', 'Christmas Team Trivia — lighthearted questions about Christmas, carols, and the season', '{x} / Games Team', 'Games Team'],
  ['10:20–10:25 AM', 'Raffle Draw — Round 1', '{x} / Raffle Team', 'Raffle Team'],
  ['10:25–11:00 AM', 'PotBless Feast & Fellowship', '{x} / PotBless and Ushering Teams', 'PotBless and Ushering Teams'],
  ['11:00–11:25 AM', 'MoveMenT Christmas Game Challenge — Christmas relay or “Name That Christmas Carol”', '{x} / Games Team / EXALT MOVEMENT', 'Games Team / EXALT MOVEMENT'],
  ['11:25–11:35 AM', 'Grand-Prize Raffle Draw', '{x} / Raffle Team', 'Raffle Team'],
  ['11:35–11:40 AM', 'Birthday and first-timer appreciation, thank-yous, and group photo', '{h}', '{h}'],
  ['11:40–11:45 AM', 'Closing prayer and formal program close', '{x} / {h}', '{h}'],
  ['11:45 AM–12:00 PM', 'Departure and light cleanup', '{x} / All volunteers', 'All volunteers']
];

function christmasSchedule_(p) {
  var hosts = p.host1 ? p.host1 + (p.host2 ? ' & ' + p.host2 : '') : 'Hosts';
  return XMAS_ROWS_.map(function (r, i) {
    var typed = i === 7 ? '' : String(p['xc' + i] || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    var lead;
    if (r[2] === null) lead = p.icSpeaker || r[3];
    else lead = typed ? r[2].replace('{x}', function () { return typed; }) : r[3];
    lead = lead.replace(/\{h\}/g, function () { return hosts; });
    return [r[0], r[1], lead, ''];
  });
}

function leaderSetPasscode_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var code = String(d.newPasscode || '').trim();
  if (code && !validPasscode_(code)) return { ok: false, error: 'Use 5 to 12 letters or numbers, no spaces.' };
  if (!code) code = generatePasscode_();
  storePasscode_(code);
  return { ok: true, passcode: code, updated: props_().getProperty('PASSCODE_UPDATED') };
}

function leaderChangePin_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var next = String(d.newPin || '');
  if (next.length < 6 || next.length > 40) return { ok: false, error: 'The new PIN must be at least 6 characters.' };
  storePin_(next);
  return { ok: true };
}

/* ---------- Sheet menu (recovery and first-time setup; only people who can edit the Sheet see it work) ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('MoveMent Admin')
    .addItem('Set leader PIN', 'menuSetLeaderPin')
    .addItem('Set event passcode', 'menuSetPasscode')
    .addSeparator()
    .addItem('Import members: preview (adds nobody)', 'menuImportPreview')
    .addItem('Import members: add them to Members', 'menuImportMembers')
    .addToUi();
}

function menuSetLeaderPin() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Set leader PIN',
    'Enter a new leader PIN (at least 6 characters). Core leaders use it on the website to change the event passcode. Share it only with them.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var pin = r.getResponseText();
  if (pin.length < 6) { ui.alert('The PIN must be at least 6 characters. Nothing was changed.'); return; }
  storePin_(pin);
  var msg = 'Leader PIN saved.';
  if (!props_().getProperty('EVENT_PASSCODE')) {
    var code = generatePasscode_();
    storePasscode_(code);
    msg += '\n\nA first event passcode was created for you: ' + code + '\nLeaders can change it on the website.';
  }
  ui.alert(msg);
}

function menuSetPasscode() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Set event passcode',
    'Enter a passcode of 5 to 12 letters or numbers, or leave blank to generate a random 6-digit one.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var code = r.getResponseText().trim();
  if (code && !validPasscode_(code)) { ui.alert('Use 5 to 12 letters or numbers, no spaces. Nothing was changed.'); return; }
  if (!code) code = generatePasscode_();
  storePasscode_(code);
  ui.alert('The event passcode is now: ' + code);
}

/* ============================ MEMBER IMPORT ============================
 * One-time migration from the old attendance spreadsheet.
 *  1. Paste the old sheet (header row included) into a tab named "Import". Headers are matched by name.
 *  2. Menu "MoveMent Admin" > "Import members: preview" shows what would happen and changes nothing.
 *  3. "Import members: add them to Members" appends the new people. It never edits or deletes an existing
 *     member, and it skips anyone whose name is already in Members (or repeated in Import). A shared mobile
 *     number alone is not a duplicate (couples and families share one); those are counted and added.
 * Old attendance columns (headers like 29-AUG-2026 with TRUE) become attendance marks ("Present").
 * Gaps are left blank: members are asked to fill them in at their next check-in (see PROFILE COMPLETION).
 */
var IMPORT_SHEET = 'Import';

function importCore_(apply) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var src = ss.getSheetByName(IMPORT_SHEET);
  if (!src || src.getLastRow() < 2) return { ok: false, error: 'Paste the old sheet into a tab named "' + IMPORT_SHEET + '" first (header row included).' };

  var heads = src.getRange(1, 1, 1, src.getLastColumn()).getValues()[0];
  var col = {}, dates = [];
  heads.forEach(function (t, i) {
    var k = dateKey_(t);
    if (k) { dates.push({ key: k, i: i }); return; }
    var canon = ALIASES[String(t).trim().toLowerCase()];
    if (canon && col[canon] === undefined) col[canon] = i;
  });
  if (col['Full Name'] === undefined) return { ok: false, error: 'The Import tab needs a "Full name" column.' };

  var data = src.getRange(2, 1, src.getLastRow() - 1, src.getLastColumn()).getValues();
  var members = loadMembers_(true);       // callers hold the script lock (see the two menu functions)
  var seenName = {}, seenPhone = {};
  members.list.forEach(function (m) { seenName[tokenKey_(m.name)] = 1; if (m.contactDigits) seenPhone[m.contactDigits] = 1; });

  var cell = function (r, name) { return col[name] === undefined ? '' : r[col[name]]; };
  var out = [], skipped = { blank: 0, duplicate: 0 }, fixed = { phone: 0, lifeStage: 0, dgroup: 0 }, sharedPhone = 0, gaps = {};
  var bump = function (k) { gaps[k] = (gaps[k] || 0) + 1; };

  data.forEach(function (r) {
    var name = clean_(cell(r, 'Full Name'), 100);
    if (!name) { skipped.blank++; return; }

    var phone = '';
    var rawPhone = cell(r, 'Contact Number');
    var part = String(typeof rawPhone === 'number' ? Math.round(rawPhone) : rawPhone).split(/[\/,;]/)[0];
    phone = normalizePhone_(part);
    if (!isValidMobile_(phone)) phone = '';
    else if (typeof rawPhone === 'number') fixed.phone++;      // a number cell had lost its leading 0

    // Same name means the same person. A shared mobile number alone does not: couples and families share one.
    var key = tokenKey_(name);
    if (seenName[key]) { skipped.duplicate++; return; }
    seenName[key] = 1;
    if (phone) { if (seenPhone[phone]) sharedPhone++; seenPhone[phone] = 1; }

    var age = Number(cell(r, 'Age'));
    age = (isFinite(age) && age >= 1 && age <= 120 && Math.floor(age) === age) ? age : '';
    var ls = clean_(cell(r, 'Life Stage'), 60);
    if (ls && ls.charAt(0) !== ls.charAt(0).toUpperCase()) { ls = ls.charAt(0).toUpperCase() + ls.slice(1); fixed.lifeStage++; }   // "married" to "Married"; the rest is left as typed
    var dgRaw = clean_(cell(r, 'Part of a DGroup?'), 100);
    var dg = ynValue_(dgRaw) || dgRaw;                          // free text such as "nextgen" is kept as written
    if (dg !== dgRaw) fixed.dgroup++;
    var lead = ynValue_(cell(r, 'Are you a DGroup Leader?')) || clean_(cell(r, 'Are you a DGroup Leader?'), 20);
    var placed = cell(r, 'Date placed in D-Group');
    if (Object.prototype.toString.call(placed) === '[object Date]') placed = Utilities.formatDate(placed, TZ, 'yyyy-MM-dd');

    var rec = {
      'Full Name': name, 'Age': age, 'Life Stage': ls, 'Home Address': clean_(cell(r, 'Home Address'), 200), 'Contact Number': phone,
      'Part of a DGroup?': dg, 'Date placed in D-Group': clean_(placed, 40), 'Are you a DGroup Leader?': lead,
      'DGroup Leader': clean_(cell(r, 'DGroup Leader'), 100),
      'Church Affiliations': clean_(cell(r, 'Church Affiliations'), 120),
      'How Did You Hear About Movement': clean_(cell(r, 'How Did You Hear About Movement'), 120),
      'Who Invited You': clean_(cell(r, 'Who Invited You'), 100)
    };
    missingFields_({ age: age, lifeStage: ls, address: rec['Home Address'], contactDigits: phone, dgroup: dg,
      dgroupLeader: rec['DGroup Leader'], isLeader: lead, wants: '' }).forEach(bump);
    var marks = {};
    dates.forEach(function (d) { var v = r[d.i]; if (v === true || String(v).trim().toUpperCase() === 'TRUE') marks[d.key] = 'Present'; });
    out.push({ rec: rec, marks: marks });
  });

  // Only dates somebody was marked present on become columns. An empty future column would count as a missed event for everyone.
  var used = {};
  out.forEach(function (o) { Object.keys(o.marks).forEach(function (k) { used[k] = 1; }); });
  var usedDates = dates.filter(function (d) { return used[d.key]; });

  var summary = { ok: true, read: data.length, toAdd: out.length, skipped: skipped, fixed: fixed, gaps: gaps, sharedPhone: sharedPhone,
    attendanceMarks: out.reduce(function (n, o) { return n + Object.keys(o.marks).length; }, 0),
    dateColumns: usedDates.length, dateColumnsEmpty: dates.length - usedDates.length };
  if (!apply || !out.length) return summary;

  var sh = members.sheet;
  var h = headerMap_(sh);
  var dateCol = {};
  usedDates.forEach(function (d) { dateCol[d.key] = ensureDateColumn_(sh, d.key); });
  var width = sh.getLastColumn();
  var next = maxIdNumber_(members.list.map(function (m) { return [m.id]; })) + 1;
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
  var rows = out.map(function (o) {
    var row = new Array(width).fill('');
    o.rec['Member ID'] = formatId_(next++);
    o.rec['Date Registered'] = 'Imported ' + stamp;
    Object.keys(o.rec).forEach(function (k) { if (h[k]) row[h[k] - 1] = o.rec[k]; });
    Object.keys(o.marks).forEach(function (k) { row[dateCol[k] - 1] = o.marks[k]; });
    return row;
  });
  var start = sh.getLastRow() + 1;
  if (start + rows.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), start + rows.length - sh.getMaxRows());
  if (h['Contact Number']) sh.getRange(start, h['Contact Number'], rows.length, 1).setNumberFormat('@');
  if (h['Member ID']) sh.getRange(start, h['Member ID'], rows.length, 1).setNumberFormat('@');
  sh.getRange(start, 1, rows.length, width).setValues(rows);
  bustCaches_();
  summary.added = rows.length;
  return summary;
}

function importText_(s, applied) {
  if (!s.ok) return s.error;
  var g = Object.keys(s.gaps).map(function (k) { return k + ': ' + s.gaps[k]; }).join(', ') || 'none';
  return (applied ? 'Added ' + s.added + ' members.' : 'Preview only. No members were added.') +
    '\n\nRows read: ' + s.read + '\nNew members' + (applied ? ' added' : ' to add') + ': ' + s.toAdd +
    '\nSkipped (no name): ' + s.skipped.blank + '\nSkipped (same name already in Members, or repeated): ' + s.skipped.duplicate +
    '\nAdded anyway, mobile number shared with another person: ' + s.sharedPhone +
    '\nMobile numbers repaired (lost leading 0): ' + s.fixed.phone + '\nLife stages tidied (e.g. married to Married): ' + s.fixed.lifeStage +
    '\nDGroup answers tidied (e.g. YES to Yes): ' + s.fixed.dgroup + '\nAttendance marks ' + (applied ? 'written' : 'to write') + ': ' + s.attendanceMarks +
    ' (' + s.dateColumns + ' date columns' + (s.dateColumnsEmpty ? '; ' + s.dateColumnsEmpty + ' empty date column(s) not created' : '') +
    ')\n\nPeople who will be asked for a detail at their next check-in\n(a person can appear under more than one): ' + g;
}

function menuImportPreview() {
  var ui = SpreadsheetApp.getUi();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { ui.alert(importText_(importCore_(false), false)); }
  catch (e) { ui.alert('Could not read the sheets. Run setupSheets() first, then try again.'); }
  finally { lock.releaseLock(); }
}

function menuImportMembers() {
  var ui = SpreadsheetApp.getUi();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var pre = importCore_(false);
    if (!pre.ok || !pre.toAdd) { ui.alert(importText_(pre, false)); return; }
    var go = ui.alert('Add ' + pre.toAdd + ' members to the Members tab?', 'Existing members are never changed. Run the preview first if you have not. Tip: File > Version history > Name current version, so you can go back.', ui.ButtonSet.YES_NO);
    if (go !== ui.Button.YES) return;
    ui.alert(importText_(importCore_(true), true));
  } catch (e) {
    ui.alert('The import could not finish. Nothing may have been added, so check the Members tab before running it again.');
  } finally { lock.releaseLock(); }
}


/* ============================ EVENT RSVP ============================
 * Additive feature. Tabs: "Events" (one row per event, one Active) and "RSVPs".
 * Two PUBLIC actions (no passcode): rsvpInfo and rsvpSubmit. They return aggregates and the
 * submitter's own echo only. There is deliberately NO public list or search of RSVPs.
 * The deadline is checked here on the server (Asia/Manila), never by the visitor's clock.
 * "RSVP Cap" = maximum people (adults + kids) who may RSVP; blank or 0 = no cap.
 */

function nowMs_() { return Date.now(); }

/** Like ensureHeaders_ but WITHOUT the Members aliases ("Name" and "Contact" must stay as they are). */
function ensureCols_(sh, wanted) {
  var hasRows = sh.getLastRow() > 0;
  var heads = hasRows ? sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0] : [];
  var have = {};
  heads.forEach(function (t) { have[String(t).trim().toLowerCase()] = true; });
  var col = hasRows ? sh.getLastColumn() : 0;
  wanted.forEach(function (name) {
    if (!have[name.toLowerCase()]) {
      col++;
      sh.getRange(1, col).setValue(name).setFontWeight('bold').setBackground('#17a8bd').setFontColor('#ffffff');
    }
  });
}

/** {header: columnNumber} for the wanted headers (adds missing ones at the end). */
function hmap_(sh, wanted) {
  ensureCols_(sh, wanted);
  var heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  var idx = {};
  heads.forEach(function (t, i) { var k = String(t).trim().toLowerCase(); if (!idx[k]) idx[k] = i + 1; });
  var map = {};
  wanted.forEach(function (n) { map[n] = idx[n.toLowerCase()]; });
  return map;
}

/** Creates the Events and RSVPs tabs if missing and seeds the first event. Never deletes anything. */
function ensureRsvpSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ev = ss.getSheetByName(EVENTS_SHEET) || ss.insertSheet(EVENTS_SHEET);
  var eh = hmap_(ev, EVENT_HEADERS);
  ev.setFrozenRows(1);
  if (ev.getMaxRows() > 1) ev.getRange(2, 1, ev.getMaxRows() - 1, ev.getLastColumn()).setNumberFormat('@');   // keep dates as plain text
  if (ev.getLastRow() < 2) {
    var row = new Array(ev.getLastColumn()).fill('');
    var seed = {
      'Event Key': 'potbless-2026-12-19', 'Title': 'White Christmas Party', 'Date': '2026-12-19',
      'RSVP Deadline': '2026-12-18 23:59', 'RSVP Cap': '', 'Buffer %': '15',
      'Food Categories': DEFAULT_CATEGORIES, 'Active': 'TRUE'
    };
    Object.keys(seed).forEach(function (k) { row[eh[k] - 1] = seed[k]; });
    ev.getRange(2, 1, 1, row.length).setValues([row]);
  }
  var rs = ss.getSheetByName(RSVPS_SHEET) || ss.insertSheet(RSVPS_SHEET);
  var rh = hmap_(rs, RSVP_HEADERS);
  rs.setFrozenRows(1);
  if (rs.getMaxRows() > 1) RSVP_TEXT_COLS.forEach(function (n) { rs.getRange(2, rh[n], rs.getMaxRows() - 1, 1).setNumberFormat('@'); });
  var dr = ss.getSheetByName(DRAWS_SHEET) || ss.insertSheet(DRAWS_SHEET);
  hmap_(dr, DRAW_HEADERS);
  dr.setFrozenRows(1);
}

/** The RSVPs tab. A public request never creates sheets: run setupSheets() once instead. */
function rsvpSheet_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(RSVPS_SHEET);
  if (!sh) throw new Error('Run setupSheets() first.');
  return sh;
}

function isTruthy_(s) { return /^(true|yes|y|1)$/i.test(String(s).trim()); }

/** "Main:8, Side:6" to [{name:'Main', target:8}, ...] */
function parseCats_(s) {
  var out = [];
  String(s || '').split(',').forEach(function (part) {
    var m = part.split(':');
    var name = clean_(m[0], 30);
    if (name) out.push({ name: name, target: Math.max(0, Math.min(999, parseInt(m[1], 10) || 0)) });
  });
  return out;
}

/** All events as objects. */
function readEvents_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(EVENTS_SHEET);
  if (!sh) return { sheet: null, h: {}, list: [] };         // not set up yet: behaves as "no event"
  var h = hmap_(sh, EVENT_HEADERS);
  var last = sh.getLastRow();
  var out = [];
  if (last < 2) return { sheet: sh, h: h, list: out };
  sh.getRange(2, 1, last - 1, sh.getLastColumn()).getDisplayValues().forEach(function (r, i) {
    var g = function (n) { return String(r[h[n] - 1] == null ? '' : r[h[n] - 1]).trim(); };
    if (!g('Event Key')) return;
    out.push({
      row: i + 2, key: g('Event Key'), title: g('Title'), date: g('Date'), deadline: g('RSVP Deadline'),
      cap: Math.max(0, parseInt(g('RSVP Cap'), 10) || 0),
      buffer: g('Buffer %') === '' ? 15 : Math.max(0, Math.min(100, Number(g('Buffer %')) || 0)),
      catsRaw: g('Food Categories'), cats: parseCats_(g('Food Categories')), active: isTruthy_(g('Active'))
    });
  });
  return { sheet: sh, h: h, list: out };
}

function activeEvent_() {
  var list = readEvents_().list;
  for (var i = 0; i < list.length; i++) if (list[i].active) return list[i];
  return null;
}

/** "2026-12-18 23:59" (Manila) to epoch ms. Blank = no deadline (null). Unreadable = 0 (treated as closed). */
function deadlineMs_(s) {
  s = String(s || '').trim();
  if (!s) return null;
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (!m) return 0;
  var h = m[4] == null ? 23 : Number(m[4]), mi = m[5] == null ? 59 : Number(m[5]);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi, 59, 999) - 8 * 3600000;   // Manila is UTC+8, no DST
}

/** {open, reason} for an event given how many people are already signed up. Server clock only. */
function rsvpOpenState_(ev, people) {
  var dl = deadlineMs_(ev.deadline);
  if (dl !== null && nowMs_() > dl) return { open: false, reason: 'deadline' };
  if (ev.cap && people >= ev.cap) return { open: false, reason: 'cap' };
  return { open: true, reason: '' };
}

function readRsvps_(eventKey) {
  var sh = rsvpSheet_();
  var h = hmap_(sh, RSVP_HEADERS);
  var last = sh.getLastRow();
  var list = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, sh.getLastColumn()).getDisplayValues().forEach(function (r, i) {
      var g = function (n) { return String(r[h[n] - 1] == null ? '' : r[h[n] - 1]).trim(); };
      if (eventKey && g('Event Key') !== eventKey) return;
      list.push({
        row: i + 2, ts: g('Timestamp'), id: g('RSVP ID'), key: g('Event Key'), name: g('Name'),
        contact: normalizePhone_(g('Contact')), adults: Number(g('Adults')) || 0, kids: Number(g('Kids')) || 0,
        cat: g('Bringing Category'), dish: g('Bringing Dish'), notes: g('Allergy/Dietary Notes'),
        memberId: g('Member ID'), status: g('Status') || 'Going',
        arrivedCount: Number(g('Arrived Count')) || 0, arrivedAt: g('Arrived At')
      });
    });
  }
  return { sheet: sh, h: h, list: list };
}

/** Counts only: how many people are coming and how many dishes cover each category. */
function rsvpAggregate_(ev) {
  var rows = readRsvps_(ev.key).list;
  var people = 0, count = 0, covered = {};
  rows.forEach(function (r) {
    if (r.status === 'Cancelled') return;
    count++;
    people += r.adults + r.kids;
    ev.cats.forEach(function (c) {
      if (r.cat && r.cat.toLowerCase() === c.name.toLowerCase()) covered[c.name] = (covered[c.name] || 0) + 1;
    });
  });
  return { key: ev.key, people: people, count: count, covered: covered };
}

function bustRsvp_() {
  try { CacheService.getScriptCache().remove('rsvp_agg_v1'); } catch (e) {}
}

/** PUBLIC. Event title/date, open or closed, and "covered X of Y" per food category. No names, no contacts. */
function rsvpInfo_() {
  var ev = activeEvent_();
  if (!ev) return { ok: true, none: true, open: false, message: 'No event is taking RSVPs right now. Walk-ins are welcome!' };
  var agg = cacheGetJson_('rsvp_agg_v1');
  if (!agg || agg.key !== ev.key) { agg = rsvpAggregate_(ev); cachePutJson_('rsvp_agg_v1', agg, 30); }
  var st = rsvpOpenState_(ev, agg.people);       // open/closed is recomputed on every call, never cached
  return {
    ok: true, key: ev.key, title: ev.title, date: ev.date, deadline: ev.deadline,
    open: st.open, reason: st.reason, message: st.open ? '' : RSVP_CLOSED_MSG, arrivalDay: ev.date === manilaDay_(),
    categories: ev.cats.map(function (c) { return { name: c.name, target: c.target, covered: agg.covered[c.name] || 0 }; })
  };
}

/** Field checks shared by the public form and a leader's manual add. Returns {error} or {f}. */
function rsvpFields_(d) {
  var name = clean_(d.name, 100);
  if (name.length < 2) return { error: 'Please enter your name.' };
  var phone = normalizePhone_(d.contact);
  if (!isValidMobile_(phone)) return { error: 'Please enter a valid mobile number, e.g. 09171234567.' };
  var adults = Math.floor(Number(d.adults));
  if (!isFinite(adults) || adults < 1 || adults > 20) return { error: 'Please tell us how many adults are coming (1 to 20).' };
  var kids = d.kids === '' || d.kids == null ? 0 : Math.floor(Number(d.kids));
  if (!isFinite(kids) || kids < 0 || kids > 20) return { error: 'Kids must be a number from 0 to 20.' };
  return { f: { name: name, phone: phone, adults: adults, kids: kids, notes: clean_(d.notes, 200) } };
}

/** Only a category the event really offers is kept; a dish needs a category. */
function resolveCat_(ev, d) {
  var cat = '', want = clean_(d.category, 30).toLowerCase();
  ev.cats.forEach(function (c) { if (c.name.toLowerCase() === want) cat = c.name; });
  return { cat: cat, dish: cat ? clean_(d.dish, 80) : '' };
}

/** Member ID when this phone belongs to a known member, otherwise ''. Caller holds the script lock. */
function memberIdForPhone_(phone) {
  try {
    var members = loadMembers_(true).list;
    for (var i = 0; i < members.length; i++) if (members[i].contactDigits === phone) return members[i].id;
  } catch (e) { /* Members tab missing: skip the link */ }
  return '';
}

/** Writes one RSVP row (new, or an update of `mine`). Keeps Arrived Count / Arrived At on update. Caller holds the lock. */
function upsertRsvp_(ev, rs, mine, f) {
  var h = rs.h, sh = rs.sheet;
  var stamp = Utilities.formatDate(new Date(nowMs_()), TZ, 'yyyy-MM-dd HH:mm:ss');
  var id = mine ? mine.id : 'RSVP-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  var vals = {
    'Timestamp': stamp, 'RSVP ID': id, 'Event Key': ev.key, 'Name': f.name, 'Contact': f.phone,
    'Adults': f.adults, 'Kids': f.kids, 'Bringing Category': f.catName, 'Bringing Dish': f.dish,
    'Allergy/Dietary Notes': f.notes, 'Member ID': f.memberId, 'Status': 'Going'
  };
  var rowIdx = mine ? mine.row : sh.getLastRow() + 1;
  if (rowIdx > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
  var width = sh.getLastColumn();
  var row = mine ? sh.getRange(rowIdx, 1, 1, width).getValues()[0] : new Array(width).fill('');
  Object.keys(vals).forEach(function (k) { row[h[k] - 1] = vals[k]; });
  RSVP_TEXT_COLS.forEach(function (n) { sh.getRange(rowIdx, h[n]).setNumberFormat('@'); });   // phone keeps its leading 0
  sh.getRange(rowIdx, 1, 1, width).setValues([row]);
  return { id: id, status: mine ? 'updated' : 'created' };
}

/**
 * PUBLIC. Create or update one RSVP, keyed by (event, phone).
 * Never reveals what is already stored: a re-submit just overwrites and echoes the caller's OWN input.
 * Only COUNTS of other guests are collected (adults, kids); never their names or ages.
 */
function rsvpSubmit_(d) {
  if (d.website) return { ok: false, error: 'Rejected.' };                          // honeypot
  var fill = Number(d.fillMs);
  if (isFinite(fill) && fill >= 0 && fill < RSVP_MIN_FILL_MS) {
    return { ok: false, error: 'That was quick! Please check your details and press Send again.' };
  }
  var chk = rsvpFields_(d);
  if (chk.error) return { ok: false, error: chk.error };
  if (!d.consent) return { ok: false, error: 'Please tick the consent box so we can save your RSVP.' };
  var f = chk.f, phone = f.phone;

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rid = clean_(d.rid, 60);
    if (rid) { var prev = cacheGetJson_('rid_' + rid); if (prev) return prev; }

    // Global and per-phone throttles (cache counters; good enough to stop floods).
    var cache = CacheService.getScriptCache();
    var minKey = 'rsvp_rate_' + Math.floor(nowMs_() / 60000);
    var phoneKey = 'rsvp_ph_' + phone;
    if (Number(cache.get(minKey) || 0) >= RSVP_RATE_PER_MIN || Number(cache.get(phoneKey) || 0) >= RSVP_PHONE_PER_10MIN) {
      return { ok: false, error: 'Lots of people are RSVPing right now. Please wait a minute and try again.' };
    }
    cache.put(minKey, String(Number(cache.get(minKey) || 0) + 1), 90);
    cache.put(phoneKey, String(Number(cache.get(phoneKey) || 0) + 1), 600);

    var ev = activeEvent_();
    if (!ev) return { ok: true, closed: true, reason: 'none', message: RSVP_CLOSED_MSG };

    var rs = readRsvps_(null);                               // all events, so the hard cap counts every row
    var mine = null, people = 0;
    rs.list.forEach(function (r) {
      if (r.key !== ev.key) return;
      if (r.contact === phone) mine = r;
      else if (r.status !== 'Cancelled') people += r.adults + r.kids;
    });
    var st = rsvpOpenState_(ev, people);
    if (!st.open) return { ok: true, closed: true, reason: st.reason, message: RSVP_CLOSED_MSG };
    if (!mine && rs.list.length >= RSVP_HARD_CAP) return { ok: true, closed: true, reason: 'cap', message: RSVP_CLOSED_MSG };
    if (ev.cap && people + f.adults + f.kids > ev.cap) {
      var left = Math.max(0, ev.cap - people);
      return { ok: false, error: left ? 'Only ' + left + ' spot' + (left === 1 ? '' : 's') + ' left. Please lower the number of guests.' : RSVP_CLOSED_MSG };
    }

    var c = resolveCat_(ev, d);
    f.catName = c.cat; f.dish = c.dish;
    f.memberId = memberIdForPhone_(phone);
    var w = upsertRsvp_(ev, rs, mine, f);

    var out = {
      ok: true, status: w.status, rsvpId: w.id, title: ev.title, date: ev.date,
      name: f.name, adults: f.adults, kids: f.kids, category: f.catName, dish: f.dish
    };
    if (rid) cachePutJson_('rid_' + rid, out, 21600);
    bustRsvp_();
    return out;
  } finally { lock.releaseLock(); }
}

/* ---------- Leader side of RSVP (all protected by the leader PIN) ---------- */

/** Expected people and the "plan for" number (expected + buffer %, rounded up). Integer-safe. */
function planFor_(expected, bufferPct) {
  return Math.ceil(expected * (100 + bufferPct) / 100 - 1e-9);
}

function eventPublic_(ev) {
  var st = rsvpOpenState_(ev, 0);
  return {
    key: ev.key, title: ev.title, date: ev.date, deadline: ev.deadline, cap: ev.cap, buffer: ev.buffer,
    categories: ev.cats, catsRaw: ev.catsRaw, active: ev.active, deadlinePassed: st.reason === 'deadline',
    phase: ev.date < manilaDay_() ? 'after' : (ev.date === manilaDay_() ? 'today' : 'before')
  };
}

/** Summary, food by category and the RSVP rows for one event. Contacts are masked like the attendance sheet. */
function leaderRsvpList_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var events = readEvents_().list;
  var ev = null;
  events.forEach(function (e) { if (d.eventKey && e.key === clean_(d.eventKey, 80)) ev = e; });
  if (!ev) ev = activeEvent_() || events[0] || null;
  var evList = events.map(function (e) { return { key: e.key, title: e.title, date: e.date, active: e.active }; });
  if (!ev) return { ok: true, none: true, events: evList };

  var list = readRsvps_(ev.key).list;
  var going = list.filter(function (r) { return r.status !== 'Cancelled'; });
  var adults = 0, kids = 0;
  going.forEach(function (r) { adults += r.adults; kids += r.kids; });
  var expected = adults + kids;

  var food = ev.cats.map(function (c) {
    var mine = going.filter(function (r) { return r.cat && r.cat.toLowerCase() === c.name.toLowerCase(); });
    return {
      name: c.name, target: c.target, signed: mine.length, gap: Math.max(0, c.target - mine.length),
      dishes: mine.map(function (r) { return { dish: r.dish, who: shortName_(r.name) }; })
    };
  });
  var noFood = going.filter(function (r) { return !r.cat; }).length;
  var arrived = going.filter(function (r) { return r.arrivedCount > 0; });

  return {
    ok: true, event: eventPublic_(ev), events: evList,
    summary: {
      rsvps: list.length, going: going.length, cancelled: list.length - going.length,
      adults: adults, kids: kids, expected: expected, buffer: ev.buffer, plan: planFor_(expected, ev.buffer),
      arrivedRsvps: arrived.length,
      arrivedPeople: arrived.reduce(function (n, r) { return n + r.arrivedCount; }, 0),
      notYetArrived: going.length - arrived.length, notBringing: noFood
    },
    food: food,
    rsvps: list.map(function (r) {
      return {
        id: r.id, name: r.name, contact: maskContact_(r.contact), adults: r.adults, kids: r.kids,
        category: r.cat, dish: r.dish, notes: r.notes, memberId: r.memberId, status: r.status,
        when: r.ts, arrivedCount: r.arrivedCount, arrivedAt: r.arrivedAt
      };
    })
  };
}

/** Cancel, restore or delete one RSVP by its id. */
function leaderRsvpEdit_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var id = clean_(d.rsvpId, 40);
  var op = String(d.op || '');
  if (!id || ['cancel', 'restore', 'delete'].indexOf(op) < 0) return { ok: false, error: 'Nothing to do.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rs = readRsvps_(null);
    var rec = rs.list.filter(function (r) { return r.id === id; })[0];
    if (!rec) return { ok: false, error: 'That RSVP was not found. It may already be deleted.' };
    if (op === 'delete') rs.sheet.deleteRow(rec.row);
    else rs.sheet.getRange(rec.row, rs.h['Status']).setValue(op === 'cancel' ? 'Cancelled' : 'Going');
    bustRsvp_();
    return { ok: true, op: op, rsvpId: id };
  } finally { lock.releaseLock(); }
}

/** A leader adds an RSVP by hand (e.g. someone who called). Ignores the deadline and cap on purpose. */
function leaderRsvpAdd_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var chk = rsvpFields_(d);
  if (chk.error) return { ok: false, error: chk.error };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var events = readEvents_().list, ev = null;
    events.forEach(function (e) { if (d.eventKey && e.key === clean_(d.eventKey, 80)) ev = e; });
    if (!ev) ev = activeEvent_();
    if (!ev) return { ok: false, error: 'There is no event yet. Set one up first.' };
    var rs = readRsvps_(null);
    var f = chk.f, mine = null;
    rs.list.forEach(function (r) { if (r.key === ev.key && r.contact === f.phone) mine = r; });
    var c = resolveCat_(ev, d);
    f.catName = c.cat; f.dish = c.dish; f.memberId = memberIdForPhone_(f.phone);
    var w = upsertRsvp_(ev, rs, mine, f);
    bustRsvp_();
    return { ok: true, status: w.status, rsvpId: w.id };
  } finally { lock.releaseLock(); }
}

function validDate_(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  var t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCFullYear() === +m[1] && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}

/** Validates the event form. Returns {error} or {v} with text ready to store. */
function eventFields_(d) {
  var title = clean_(d.title, 100);
  if (title.length < 3) return { error: 'Please give the event a title.' };
  var date = String(d.date || '').trim();
  if (!validDate_(date)) return { error: 'Please choose the event date.' };
  var deadline = String(d.deadline || '').trim();
  if (deadline) {
    var m = deadline.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/);
    if (!m || !validDate_(m[1]) || +m[2] > 23 || +m[3] > 59) return { error: 'The RSVP deadline needs a date and time.' };
    deadline = m[1] + ' ' + ('0' + m[2]).slice(-2) + ':' + m[3];
  }
  var cap = d.cap === '' || d.cap == null ? 0 : Math.floor(Number(d.cap));
  if (!isFinite(cap) || cap < 0 || cap > 5000) return { error: 'The RSVP cap must be 0 (no limit) to 5000.' };
  var buffer = d.buffer === '' || d.buffer == null ? 15 : Number(d.buffer);
  if (!isFinite(buffer) || buffer < 0 || buffer > 100) return { error: 'The buffer must be between 0 and 100 percent.' };
  var cats = parseCats_(d.categories).slice(0, 12);
  return { v: {
    title: title, date: date, deadline: deadline, cap: cap, buffer: buffer,
    cats: cats.map(function (c) { return c.name + ':' + c.target; }).join(', ')
  } };
}

function setEventRow_(ev, h, sh, row, v, active) {
  var set = function (n, val) { sh.getRange(row, h[n]).setNumberFormat('@').setValue(val); };
  set('Title', v.title); set('Date', v.date); set('RSVP Deadline', v.deadline);
  set('RSVP Cap', v.cap ? String(v.cap) : ''); set('Buffer %', String(v.buffer)); set('Food Categories', v.cats);
  set('Active', active ? 'TRUE' : 'FALSE');
}

/** Only one event takes RSVPs at a time. */
function deactivateOthers_(keepKey) {
  var evs = readEvents_();
  evs.list.forEach(function (e) {
    if (e.key !== keepKey && e.active) evs.sheet.getRange(e.row, evs.h['Active']).setNumberFormat('@').setValue('FALSE');
  });
}

function leaderEventSave_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var chk = eventFields_(d);
  if (chk.error) return { ok: false, error: chk.error };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var evs = readEvents_();
    var key = clean_(d.eventKey, 80);
    var ev = evs.list.filter(function (e) { return e.key === key; })[0];
    if (!ev) return { ok: false, error: 'That event was not found.' };
    var active = d.active === undefined ? ev.active : !!d.active;
    setEventRow_(ev, evs.h, evs.sheet, ev.row, chk.v, active);
    if (active) deactivateOthers_(ev.key);
    bustRsvp_();
    return { ok: true, eventKey: ev.key };
  } finally { lock.releaseLock(); }
}

function slug_(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); }

/** Copies an event's settings into a new, active event (title and date required; deadline defaults to the day before). */
function leaderEventDuplicate_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var evs = readEvents_();
    var src = evs.list.filter(function (e) { return e.key === clean_(d.fromKey, 80); })[0];
    if (!src) return { ok: false, error: 'The event to copy was not found.' };
    var date = String(d.date || '').trim();
    var deadline = String(d.deadline || '').trim();
    if (!deadline && validDate_(date)) {
      var p = date.split('-'), prev = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] - 1));
      deadline = prev.getUTCFullYear() + '-' + ('0' + (prev.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + prev.getUTCDate()).slice(-2) + ' 23:59';
    }
    var chk = eventFields_({ title: d.title, date: date, deadline: deadline, cap: src.cap, buffer: src.buffer, categories: src.catsRaw });
    if (chk.error) return { ok: false, error: chk.error };
    var base = slug_(chk.v.title) + '-' + chk.v.date, key = base, n = 2;
    var taken = {};
    evs.list.forEach(function (e) { taken[e.key] = true; });
    while (taken[key]) key = base + '-' + (n++);
    var row = evs.sheet.getLastRow() + 1;
    if (row > evs.sheet.getMaxRows()) evs.sheet.insertRowsAfter(evs.sheet.getMaxRows(), 20);
    evs.sheet.getRange(row, evs.h['Event Key']).setNumberFormat('@').setValue(key);
    setEventRow_(null, evs.h, evs.sheet, row, chk.v, true);
    deactivateOthers_(key);
    bustRsvp_();
    return { ok: true, eventKey: key };
  } finally { lock.releaseLock(); }
}

/* ---------- Door flow: link an RSVP to a person who arrives ---------- */

function clampGroup_(v) {
  var n = Math.floor(Number(v));
  return isFinite(n) && n >= 1 ? Math.min(n, 40) : 0;
}
function manilaDay_() { return Utilities.formatDate(new Date(nowMs_()), TZ, 'yyyy-MM-dd HH:mm:ss').slice(0, 10); }

/** The event happening TODAY (Manila). An RSVP for another day is never marked as arrived. */
function arrivalEvent_() {
  var today = manilaDay_(), hit = null;
  readEvents_().list.forEach(function (e) { if (e.date === today && (!hit || e.active)) hit = e; });
  return hit;
}
function findRsvpFor_(list, memberId, phone) {
  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if ((memberId && r.memberId === memberId) || (phone && r.contact === phone)) return r;
  }
  return null;
}

/** Never lets an RSVP problem break a check-in or registration. */
function arrivalHook_(memberId, phone, groupSize) {
  try { recordArrival_(memberId, phone, groupSize); } catch (e) { /* the RSVP feature must not affect check-in */ }
}

/** Marks the matching RSVP as arrived. Caller holds the script lock. Idempotent unless a group size is given. */
function recordArrival_(memberId, phone, groupSize) {
  var ev = arrivalEvent_();
  if (!ev) return;
  var rs = readRsvps_(ev.key);
  var mine = findRsvpFor_(rs.list, memberId, phone);
  if (!mine || mine.status === 'Cancelled') return;
  if (mine.arrivedCount > 0 && !groupSize) return;
  var count = groupSize || (mine.adults + mine.kids);
  var time = Utilities.formatDate(new Date(nowMs_()), TZ, 'hh:mm a');
  rs.sheet.getRange(mine.row, rs.h['Arrived Count']).setValue(count);
  rs.sheet.getRange(mine.row, rs.h['Arrived At']).setNumberFormat('@').setValue(time);
  if (!mine.memberId && memberId) rs.sheet.getRange(mine.row, rs.h['Member ID']).setNumberFormat('@').setValue(memberId);
  bustRsvp_();
}

/** Undo of a check-in also un-marks the RSVP. */
function clearArrival_(memberId, phone) {
  var ev = arrivalEvent_();
  if (!ev) return;
  var rs = readRsvps_(ev.key);
  var mine = findRsvpFor_(rs.list, memberId, phone);
  if (!mine || !mine.arrivedCount) return;
  rs.sheet.getRange(mine.row, rs.h['Arrived Count']).clearContent();
  rs.sheet.getRange(mine.row, rs.h['Arrived At']).clearContent();
  bustRsvp_();
}

/**
 * PASSCODE protected. "I pre-registered": exact mobile match only. Returns a short, masked summary
 * (first name + last initial, counts) and, if that phone already belongs to a member, that member's public view.
 */
function rsvpLookup_(d) {
  var phone = normalizePhone_(d.contact);
  if (!isValidMobile_(phone)) return { ok: false, error: 'Please enter a valid mobile number, e.g. 09171234567.' };
  var ev = arrivalEvent_();
  if (!ev) return { ok: true, found: false, reason: 'noevent' };
  var mine = readRsvps_(ev.key).list.filter(function (r) { return r.contact === phone && r.status !== 'Cancelled'; })[0];
  if (!mine) return { ok: true, found: false, reason: 'norsvp', title: ev.title };
  var member = null;
  try {
    loadMembers_(false).list.forEach(function (r) { if (!member && r.contactDigits === phone) member = publicView_(r); });
  } catch (e) { /* no Members tab: treat as a new person */ }
  return {
    ok: true, found: true, title: ev.title, name: shortName_(mine.name), adults: mine.adults, kids: mine.kids,
    total: mine.adults + mine.kids, arrived: mine.arrivedCount > 0, arrivedAt: mine.arrivedAt, member: member
  };
}

/** LEADER. Appends raffle results to the "Raffle Draws" tab. Optional: the wheel works without it.
 *  Never creates the tab (run setupSheets once), never trusts the client's row count, and blocks formula injection. */
function leaderLogDraws_(d) {
  var denied = checkPin_(d.pin);
  if (denied) return denied;
  var list = d.draws;
  if (!Array.isArray(list) || !list.length) return { ok: false, error: 'There are no draws to save.' };
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DRAWS_SHEET);
  if (!sh) return { ok: false, error: 'Run setupSheets() once to create the Raffle Draws tab.' };
  var h = hmap_(sh, DRAW_HEADERS);
  var key = clean_(d.eventKey, 80);
  var rows = [];
  list.slice(0, DRAW_MAX_PER_CALL).forEach(function (x) {
    var winner = clean_(x && x.winner, 120);
    if (!winner) return;
    var row = new Array(sh.getLastColumn()).fill('');
    row[h['Timestamp'] - 1] = Utilities.formatDate(new Date(nowMs_()), TZ, 'yyyy-MM-dd HH:mm:ss');
    row[h['Event Key'] - 1] = key;
    row[h['Draw #'] - 1] = Math.max(0, Math.floor(Number(x.n)) || 0);
    row[h['Prize'] - 1] = clean_(x.prize, 120);
    row[h['Winner'] - 1] = winner;
    row[h['Pool Size'] - 1] = Math.max(0, Math.floor(Number(x.pool)) || 0);
    row[h['Redraw'] - 1] = x.redraw ? 'Yes' : '';
    rows.push(row);
  });
  if (!rows.length) return { ok: false, error: 'There are no draws to save.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var start = sh.getLastRow() + 1;
    if (start + rows.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 20);
    sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
    return { ok: true, saved: rows.length };
  } finally { lock.releaseLock(); }
}
