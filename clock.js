/* Opas Uhr. Plain ES5 so it runs on iOS 12 Safari (iPad Air 1).
   Times, meals, outings and appointments live in settings.json, not here. */
(function () {
  'use strict';

  var APP_VERSION = '18';            // bump together with version.txt to make the iPad reload new code
  var REFRESH_MS = 10 * 60 * 1000;  // look for new settings every 10 minutes
  var STALE_MS = 24 * 60 * 60 * 1000;
  var GLOW_MINUTES = 15;
  var APPT_TURN_MS = 10 * 1000;     // grandma's line: two dates take turns every 10 seconds            // the meal circle glows during the last 15 minutes
  var STORE_SETTINGS = 'opasUhr.settings';
  var STORE_FETCHED = 'opasUhr.fetchedAt';
  var STORE_DONE = 'opasUhr.done';
  var STORE_PHOTO_SOURCE = 'opasUhr.photoSource'; // { url, key } of Marvin's private Google script; only ever stored on the iPad
  var STORE_PHOTO_IDS = 'opasUhr.photoIds';
  var PHOTO_CACHE = 'opas-photos';                // sw.js must never delete this cache
  var PHOTO_SYNC_MS = 3 * 60 * 60 * 1000;         // look for new photos every 3 hours
  var MAX_PHOTOS = 60;

  var DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  var MONTHS = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  var PERIOD_WORDS = { early: 'in der Früh', morning: 'Vormittag', midday: 'Mittag', afternoon: 'Nachmittag', evening: 'Abend', night: 'Nacht' };

  var settings = null;
  var holdTimer = null;
  var holding = null;   // the button being held, if any
  var currentTargetId = null;

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toMin(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').replace(/\s/g, ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }
  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function setText(id, text) {
    var el = $(id);
    var t = text || '\u00a0';
    if (el.textContent !== t) el.textContent = t;
  }
  function store(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private mode or full */ } }
  function load(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

  // Allows testing a time of day with ?at=11:35 (and optionally &day=2026-12-24)
  function now() {
    var q = window.location.search;
    var at = /[?&]at=(\d{1,2}):(\d{2})/.exec(q);
    if (!at) return new Date();
    var dm = /[?&]day=(\d{4})-(\d{2})-(\d{2})/.exec(q);
    var d = dm ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3])) : new Date();
    d.setHours(Number(at[1]), Number(at[2]), 0, 0);
    return d;
  }

  // ---------- settings: last good copy stays in localStorage, so it keeps running offline ----------
  function isValidSettings(s) {
    if (!s || !s.meals || !s.meals.length) return false;
    for (var i = 0; i < s.meals.length; i++) {
      if (!s.meals[i].id || !s.meals[i].name || toMin(s.meals[i].time) === null) return false;
    }
    return true;
  }

  function loadStoredSettings() {
    var raw = load(STORE_SETTINGS);
    if (!raw) return;
    try {
      var s = JSON.parse(raw);
      if (isValidSettings(s)) settings = s;
    } catch (e) { /* ignore broken copy */ }
  }

  function getJSON(url, ok, fail, timeoutMs) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url + (url.indexOf('?') < 0 ? '?' : '&') + 'nocache=' + new Date().getTime(), true);
    xhr.timeout = timeoutMs || 20000;
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) ok(xhr.responseText); else if (fail) fail('HTTP ' + xhr.status);
    };
    xhr.onerror = function () { if (fail) fail('keine Verbindung'); };
    xhr.ontimeout = function () { if (fail) fail('Zeitüberschreitung'); };
    xhr.send();
  }

  function acceptSettings(text) {
    var s;
    try { s = JSON.parse(text); } catch (e) { return false; } // a typo or an error page: keep the last good copy
    if (!isValidSettings(s)) return false;
    settings = s;
    store(STORE_SETTINGS, text);
    store(STORE_FETCHED, String(new Date().getTime()));
    render();
    return true;
  }

  // With Marvin's Google script set up (same address and read key as the photos), settings come from his Sheet.
  // settings.json on GitHub is only used when there is no script, or when the iPad has nothing saved yet.
  function refreshSettings() {
    var src = photoSource();
    function fromFile() { getJSON('settings.json', acceptSettings); }
    if (src) {
      getJSON(photoReq(src, 'action=settings'), function (text) {
        if (!acceptSettings(text) && !settings) fromFile();
      }, function () { if (!settings) fromFile(); });
    } else {
      fromFile();
    }
    // New code published? Reload, but only when the server answered (so never while offline).
    getJSON('version.txt', function (text) {
      var v = String(text).replace(/\s/g, '');
      if (v && v !== APP_VERSION) window.location.reload();
    });
  }

  // ---------- grandma's "done" marks, per day, in the order she pressed them ----------
  function todaysDone(d) {
    var all;
    try { all = JSON.parse(load(STORE_DONE) || '{}') || {}; } catch (e) { all = {}; }
    var list = all[dayKey(d)];
    if (!list) return [];
    if (list instanceof Array) return list;
    var out = [];                      // older format: { mealId: true }
    for (var k in list) if (list.hasOwnProperty(k) && list[k]) out.push(k);
    return out;
  }
  function saveTodaysDone(list) {
    var keep = {};
    keep[dayKey(now())] = list;        // older days are forgotten
    store(STORE_DONE, JSON.stringify(keep));
  }
  function markDone(mealId) {
    var list = todaysDone(now());
    if (list.indexOf(mealId) < 0) list.push(mealId);
    saveTodaysDone(list);
  }
  function undoLast() {
    var list = todaysDone(now());
    list.pop();
    saveTodaysDone(list);
  }
  function isDone(mealId, d) { return todaysDone(d).indexOf(mealId) >= 0; }

  // ---------- time in words, Austrian style, in quarter-hour steps ----------
  // Never says a time that has not come yet (dementia review, point 5): within 2 minutes of a quarter the plain words,
  // 3-7 minutes before it "gleich ...", 3-7 minutes after it "kurz nach ...". 06:53 = "gleich sieben Uhr".
  var HOUR_WORDS = ['zwölf', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf'];
  function quarterWords(quarters) {   // quarters since midnight -> "viertel zwölf"
    var h = Math.floor(quarters / 4) % 12;
    var q = quarters % 4;
    var next = HOUR_WORDS[(h + 1) % 12];
    if (q === 0) return (h === 1 ? 'ein' : HOUR_WORDS[h]) + ' Uhr';
    if (q === 1) return 'viertel ' + next;
    if (q === 2) return 'halb ' + next;
    return 'dreiviertel ' + next;
  }
  function timeParts(d) {
    var mins = d.getHours() * 60 + d.getMinutes();
    var quarters = Math.floor((mins + 7.5) / 15);   // nearest quarter
    var diff = mins - quarters * 15;                 // -7 .. +7
    return { pre: diff < -2 ? 'gleich' : diff > 2 ? 'kurz nach' : '', main: quarterWords(quarters) };
  }

  // ---------- what to show ----------
  function compute(d) {
    var s = settings || { meals: [], plans: [], appointments: [] };
    var tx = s.texts || {};
    function T(key, dflt) { return tx[key] ? String(tx[key]) : dflt; }
    var dayCfg = s.day || {};
    var win = dayCfg.mealWindowMinutes || 45;
    var dayStart = toMin(dayCfg.start) || toMin('06:30');
    var barMinutes = dayCfg.barMinutes > 0 ? dayCfg.barMinutes : 30;    // bar only shows this long before a meal (Marvin: 30 min)
    var bed = toMin(dayCfg.bedtime) || toMin('20:00');   // from this time on: good-night screen
    var mins = d.getHours() * 60 + d.getMinutes();
    var h = d.getHours();
    var i;

    var meals = [];
    var allEnds = [];
    for (i = 0; i < s.meals.length; i++) {
      var m = s.meals[i];
      var t = toMin(m.time);
      var nb = toMin(m.notBefore);
      if (nb !== null && nb > t) t = nb;              // lunch never before 11:00
      allEnds.push(t + win);
      if (!isDone(m.id, d)) meals.push({ id: m.id, name: m.name, t: t });
    }
    meals.sort(function (a, b) { return a.t - b.t; });

    var period = h < 5 ? 'night' : h < 11 ? 'morning' : h < 13 ? 'midday' : h < 17 ? 'afternoon' : 'evening';
    if (mins >= bed || mins < dayStart) period = 'night';   // dark night screen until the day starts

    var r = { period: period, showBar: true, fillPct: 0, target: null };
    var current = null, next = null;
    for (i = 0; i < meals.length; i++) {
      if (!current && mins >= meals[i].t && mins < meals[i].t + win) current = meals[i];
      if (!next && meals[i].t > mins) next = meals[i];
    }

    if (period === 'night') {
      r.icon = 'moon'; r.showBar = false;
      if (mins < dayStart) {   // after midnight: no weekday, a clear instruction
        r.lateNight = true;
        r.leadIn = T('lateNightLead', 'Es ist noch Nacht'); r.headline = T('lateNightWord', 'Weiterschlafen');
      } else {
        r.leadIn = T('nightLead', 'Schlafenszeit'); r.headline = T('nightWord', 'Guate Nacht!');
      }
    } else if (current) {
      r.target = current;
      r.leadIn = T('now', 'Jetzt gibt\u2019s'); r.headline = current.name; r.fillPct = 100; r.icon = current.id;
    } else if (!next || next.t - mins > barMinutes) {
      // No meal in the next 1.5 hours (or none left today): no bar. The time in words takes the big spot.
      r.free = true; r.showBar = false; r.icon = null;
      r.leadIn = ''; r.headline = timeParts(d).main;
    } else {
      r.target = next;
      var start = dayStart;
      for (i = 0; i < allEnds.length; i++) if (allEnds[i] <= mins && allEnds[i] > start) start = allEnds[i];
      if (next.t - barMinutes > start) start = next.t - barMinutes;   // the bar fills over the last 1.5 hours at most
      var end = next.t;
      var f = end > start ? (mins - start) / (end - start) : 1;
      r.fillPct = Math.max(6, Math.round(Math.max(0, Math.min(1, f)) * 100));
      // Say when (review point 4): "Um halb zwölf gibt's", in the last 15 minutes "Gleich gibt's"
      r.leadIn = (next.t - mins) <= 15 ? T('soonClose', 'Gleich gibt\u2019s')
        : T('soonAt', 'Um {time} gibt\u2019s').replace('{time}', quarterWords(Math.round(next.t / 15)));
      r.headline = next.name;
      r.icon = next.id;
      r.minsLeft = next.t - mins;
    }

    // An outing Marvin planned replaces the small line above the meal
    var today = dayKey(d);
    if (r.target && s.plans) {
      for (i = 0; i < s.plans.length; i++) {
        if (s.plans[i].date === today && s.plans[i].meal === r.target.id && s.plans[i].text) r.leadIn = s.plans[i].text;
      }
    }

    // Grandma's line: up to two dates that are coming up soon. They take turns every 10 seconds;
    // one that is today or tomorrow gets 3 turns for every 1 of the other.
    r.apptText = '';
    if (s.appointments) {
      var todayUTC = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
      var defFrom = (s.day && s.day.showFromDays >= 0) ? s.day.showFromDays : 10;
      var soon = [];
      for (i = 0; i < s.appointments.length; i++) {
        var a = s.appointments[i];
        var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.date || '');
        if (!p || !a.name) continue;
        var days = Math.round((Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3])) - todayUTC) / 864e5);
        var from = (typeof a.showFrom === 'number' && a.showFrom >= 0) ? a.showFrom : defFrom;
        if (days >= 0 && days <= from) soon.push({ name: a.name, days: days, order: i });
      }
      soon.sort(function (x, y) { return (x.days - y.days) || (x.order - y.order); });
      var turns = [];
      for (i = 0; i < soon.length && i < 2; i++) {
        var w = soon[i].days <= 1 ? 3 : 1;
        for (var k = 0; k < w; k++) turns.push(soon[i]);
      }
      // Marvin's free message (Texts tab, "message") joins the turns, as plain text
      var msg = String(tx.message || '').replace(/^\s+|\s+$/g, '');
      if (msg) { turns.push({ message: msg }); turns.push({ message: msg }); }
      if (turns.length) {
        var best = turns[Math.floor(d.getTime() / APPT_TURN_MS) % turns.length];
        r.apptIsMessage = !!best.message;
        r.apptText = best.message ? best.message : best.name + ' ' + (best.days === 0 ? T('today', 'heute') : best.days === 1 ? T('tomorrow', 'morgen')
          : T('inDays', 'in {n} Tagen').replace('{n}', best.days));
      }
    }

    if (period === 'night') { r.apptText = ''; r.apptIsMessage = false; }   // no dates or messages at night
    r.dayWord = r.lateNight ? 'mitten in der' : DAYS[d.getDay()];
    r.periodWord = (period === 'morning' && h < 9) ? PERIOD_WORDS.early : PERIOD_WORDS[period];
    r.timeText = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' Uhr';
    r.dateText = d.getDate() + '. ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();   // weekday is already in the top line
    r.hourDeg = (d.getHours() % 12) * 30 + d.getMinutes() * 0.5;
    return r;
  }


  // ---------- family photos: private Google Drive folder -> Marvin's Google script -> copy kept on the iPad ----------
  // One-time setup on the iPad: open the page with ?photourl=<script address>&photokey=<read key>.
  // Both are saved on the iPad only and removed from the address bar; they are never part of this public site.
  var photoIds = [];          // photos saved on the iPad, as "id_version"
  var photoDeck = [];         // shuffled order, refilled when used up
  var photoSlot = null;       // which 15-minute slot the current photo belongs to
  var photoFront = 'photoA';
    var photoSyncing = false;

  function readPhotoSetup() {
    var q = window.location.search;
    var u = /[?&]photourl=([^&]+)/.exec(q), k = /[?&]photokey=([^&]+)/.exec(q);
    if (u && k) {
      store(STORE_PHOTO_SOURCE, JSON.stringify({ url: decodeURIComponent(u[1]), key: decodeURIComponent(k[1]) }));
      // Only hide the link in the Home Screen app. In Safari it must stay in the address bar,
      // so "Add to Home Screen" saves it and the Home Screen app (separate storage on iOS) gets linked too.
      if (window.navigator.standalone && window.history && history.replaceState) history.replaceState(null, '', window.location.pathname);
    }
    if (/[?&]photooff=1/.test(q)) {           // forget the photo source on this iPad
      try { localStorage.removeItem(STORE_PHOTO_SOURCE); localStorage.removeItem(STORE_PHOTO_IDS); } catch (e) {}
      if (window.caches) caches['delete'](PHOTO_CACHE);
    }
    try { photoIds = JSON.parse(load(STORE_PHOTO_IDS) || '[]') || []; } catch (e) { photoIds = []; }
  }
  function photoSource() {
    try { var s = JSON.parse(load(STORE_PHOTO_SOURCE) || 'null'); return s && s.url && s.key ? s : null; } catch (e) { return null; }
  }
  function photoReq(src, params) {
    return src.url + (src.url.indexOf('?') < 0 ? '?' : '&') + params + '&key=' + encodeURIComponent(src.key);
  }
  function savePhotoIds() { store(STORE_PHOTO_IDS, JSON.stringify(photoIds)); }

  // What happened at the last photo check, shown at the bottom of the help page (for Marvin)
  var STORE_PHOTO_STATUS = 'opasUhr.photoStatus';
  var photoMem = {};   // used only if this Safari has no Cache Storage: photos then live in memory until the next reload
  function photoStatus(text) {
    var d = new Date();
    store(STORE_PHOTO_STATUS, pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '. ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' ' + text);
  }
  // Photos are saved as plain base64 text (no Blob), which old iPad Safari handles reliably
  function photoStore(cb) {
    if (!window.caches) {
      cb({
        put: function (k, v) { photoMem[k] = v; return Promise.resolve(); },
        get: function (k) { return Promise.resolve(photoMem[k] || null); },
        del: function (k) { delete photoMem[k]; }
      });
      return;
    }
    caches.open(PHOTO_CACHE).then(function (cache) {
      cb({
        put: function (k, v) { return cache.put('photo/' + k, new Response(v, { headers: { 'Content-Type': 'text/plain' } })); },
        get: function (k) { return cache.match('photo/' + k).then(function (res) { return res ? res.text() : null; }); },
        del: function (k) { cache['delete']('photo/' + k); }
      });
    }, function () { photoStatus('Fehler: Speicher nicht verfügbar'); photoSyncing = false; });
  }

  // Downloads new photos one by one and forgets photos Marvin removed. Keeps working offline with what it has.
  function syncPhotos() {
    var src = photoSource();
    if (!src) { photoStatus('kein Foto-Link auf diesem Gerät'); return; }
    if (photoSyncing) return;
    photoSyncing = true;
    getJSON(photoReq(src, 'action=photos'), function (text) {
      var list;
      try { list = JSON.parse(text).photos; } catch (e) { photoSyncing = false; photoStatus('Fehler: Liste unlesbar'); return; }
      if (!(list instanceof Array)) { photoSyncing = false; photoStatus('Fehler: ' + String(text).substring(0, 40)); return; }
      var wanted = [];
      for (var i = 0; i < list.length && wanted.length < MAX_PHOTOS; i++) {
        if (list[i] && list[i].id) wanted.push(String(list[i].id) + '_' + String(list[i].t || 0));
      }
      photoStore(function (ps) {
        // drop photos that are no longer in the folder (and any saved by the older Blob version)
        var keep = [], formatOk = load('opasUhr.photoFormat') === 'b64';
        for (var j = 0; j < photoIds.length; j++) {
          if (formatOk && wanted.indexOf(photoIds[j]) >= 0) keep.push(photoIds[j]);
          else ps.del(photoIds[j]);
        }
        photoIds = keep;
        store('opasUhr.photoFormat', 'b64');
        savePhotoIds();
        var missing = [], failed = 0, why = '';
        for (var k = 0; k < wanted.length; k++) if (photoIds.indexOf(wanted[k]) < 0) missing.push(wanted[k]);
        function finish() {
          photoSyncing = false;
          photoStatus(photoIds.length + ' von ' + wanted.length + ' Fotos gespeichert' + (failed ? ', ' + failed + ' fehlgeschlagen (' + why + ')' : '') + (window.caches ? '' : ' (nur im Arbeitsspeicher)'));
        }
        function next() {
          if (!missing.length) { finish(); return; }
          var key = missing.shift();
          var id = key.substring(0, key.lastIndexOf('_'));
          getJSON(photoReq(src, 'action=photo&id=' + encodeURIComponent(id)), function (b64) {
            var raw = String(b64);
            b64 = raw.replace(/\s/g, '');
            if (b64.length < 100 || !/^[A-Za-z0-9+\/=]+$/.test(b64)) {
              failed++;
              why = !raw ? 'leere Antwort' : raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').substring(0, 80);
              next(); return;
            }
            ps.put(key, b64).then(function () {
              photoIds.push(key);
              savePhotoIds();
              next();
            }, function () { failed++; why = 'Speichern ging nicht'; next(); });
          }, function (reason) { failed++; why = reason || 'Fehler'; next(); }, 90000);
        }
        next();
      });
    }, function () { photoSyncing = false; photoStatus('Fehler: Google-Skript nicht erreichbar'); });
  }

  function photoCfg() {
    var p = (settings && settings.photos) || {};
    return {
      every: p.everyMinutes > 0 ? p.everyMinutes : 15,
      show: p.showSeconds > 0 ? p.showSeconds : 60,
      from: toMin(p.from) !== null ? toMin(p.from) : toMin('06:30'),
      until: toMin(p.until) !== null ? toMin(p.until) : toMin('20:30'),
      notNearMeals: p.notNearMeals !== false,
      off: p.enabled === false
    };
  }

  // Is this a moment for a photo? Every N minutes for a short while, never at night, during a meal or just before one.
  function photoSlotNow(r, d) {
    var c = photoCfg();
    if (c.off || !photoIds.length || r.period === 'night' || (!r.showBar && !r.free)) return null;
    if (c.notNearMeals && (r.fillPct >= 100 || (r.minsLeft !== null && r.minsLeft !== undefined && r.minsLeft <= GLOW_MINUTES))) return null;
    var mins = d.getHours() * 60 + d.getMinutes();
    if (mins < c.from || mins >= c.until) return null;
    var secOfDay = mins * 60 + d.getSeconds();
    var slot = Math.floor(secOfDay / (c.every * 60));
    if (/[?&]photo=1/.test(window.location.search)) return 'test';
    if (secOfDay - slot * c.every * 60 >= c.show) return null;
    return dayKey(d) + '#' + slot;
  }

  function nextPhotoId() {
    if (!photoDeck.length) {
      photoDeck = photoIds.slice(0);
      for (var i = photoDeck.length - 1; i > 0; i--) {   // shuffle
        var j = Math.floor(Math.random() * (i + 1)), t = photoDeck[i];
        photoDeck[i] = photoDeck[j]; photoDeck[j] = t;
      }
    }
    var id = photoDeck.shift();
    return photoIds.indexOf(id) >= 0 ? id : (photoIds[0] || null);
  }

  // Loads the photo from the iPad's own copy into the hidden layer, then fades it in.
  function showPhoto(key, done) {
    if (!key) { done(false); return; }
    photoStore(function (ps) {
      ps.get(key).then(function (b64) {
        if (!b64) { done(false); return; }
        var backId = photoFront === 'photoA' ? 'photoB' : 'photoA';
        var back = $(backId), front = $(photoFront);
        var url = 'data:image/jpeg;base64,' + b64;
        back.onload = function () {
          var upright = back.naturalHeight > back.naturalWidth * 1.05;
          var blur = $('photoBlur');
          blur.style.backgroundImage = upright ? 'url(' + url + ')' : 'none';
          blur.className = upright ? 'shown' : '';
          back.className = upright ? 'shown upright' : 'shown';
          front.className = '';
          front.removeAttribute('src');
          photoFront = backId;
          done(true);
        };
        back.onerror = function () { done(false); };
        back.src = url;
      })['catch'](function () { done(false); });
    });
  }

  var photoOn = false;
  function updatePhoto(r) {
    var slot = photoSlotNow(r, photoClock());
    var st = $('stage');
    if (!slot) {
      if (photoOn) { photoOn = false; st.className = ''; }
      return;
    }
    if (slot === photoSlot) return;           // already showing (or tried) the photo for this slot
    photoSlot = slot;
    showPhoto(nextPhotoId(), function (ok) {
      if (ok && photoSlot === slot) { photoOn = true; st.className = 'photo'; }
    });
  }
  // For testing: ?photo=1 shows a photo whenever one is allowed, ignoring the every-15-minutes rhythm
  function photoClock() { return now(); }

  // ---------- drawing ----------
  function buildClockFace() {
    var ns = 'http://www.w3.org/2000/svg';
    var ticks = $('ticks'), nums = $('numerals');
    for (var i = 0; i < 12; i++) {
      var line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', '60'); line.setAttribute('y1', '24');
      line.setAttribute('x2', '60'); line.setAttribute('y2', i % 3 === 0 ? '32' : '30');
      line.setAttribute('stroke-width', i % 3 === 0 ? '3.5' : '2.5');
      line.setAttribute('transform', 'rotate(' + (i * 30) + ' 60 60)');
      ticks.appendChild(line);
      var a = i * Math.PI / 6;
      var txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', (60 + 51 * Math.sin(a)).toFixed(1));
      txt.setAttribute('y', (60 - 51 * Math.cos(a) + 5.6).toFixed(1));
      txt.setAttribute('text-anchor', 'middle');
      txt.textContent = String(i === 0 ? 12 : i);
      nums.appendChild(txt);
    }
  }

  function render() {
    var d = now();
    var r = compute(d);
    var scr = $('screen');

    var cls = 'theme-' + r.period + (r.showBar ? '' : ' nobar') + (r.free ? ' free' : '') + (r.fillPct >= 100 ? ' now' : '');
    var fetched = Number(load(STORE_FETCHED) || 0);
    if (!fetched || new Date().getTime() - fetched > STALE_MS) cls += ' stale';
    if (scr.className !== cls) scr.className = cls;

    setText('dayWord', r.dayWord);
    setText('periodWord', r.periodWord);
    var tp = timeParts(d);
    setText('timePre', tp.pre);
    $('timePre').style.display = tp.pre ? 'block' : 'none';
    setText('timeMain', tp.main);
    var twc = (tp.pre && tp.main.length > 12) ? 'tight' : '';   // three lines: a bit smaller so the meal part still fits
    if ($('timeWords').className !== twc) $('timeWords').className = twc;
    setText('leadIn', r.leadIn);
    setText('headline', r.headline);
    setText('timeText', r.timeText);
    setText('dateText', r.dateText);
    setText('apptText', r.apptText);
    var ac = r.apptIsMessage ? 'message' : '';
    if ($('apptText').className !== ac) $('apptText').className = ac;

    $('fill').style.width = r.fillPct + '%';

    // Last 15 minutes before a meal: the empty circle starts to glow, stronger as it gets closer
    var glow = (r.minsLeft !== null && r.minsLeft !== undefined && r.minsLeft <= GLOW_MINUTES)
      ? Math.max(0.15, (GLOW_MINUTES - r.minsLeft) / GLOW_MINUTES) : 0;
    $('badgeGlow').style.opacity = glow.toFixed(2);
    $('hourHand').setAttribute('transform', 'rotate(' + r.hourDeg + ' 60 60)');

    var icons = ['breakfast', 'lunch', 'coffee', 'dinner', 'moon'];
    for (var i = 0; i < icons.length; i++) {
      var g = $('icon-' + icons[i]);
      var want = icons[i] === r.icon ? 'icon on' : 'icon';
      if (g && g.getAttribute('class') !== want) g.setAttribute('class', want);
    }

    updatePhoto(r);

    // Keep the button pointed at the meal that is on screen
    currentTargetId = r.target ? r.target.id : null;
    if (!holding) {
      resetFill($('doneBtn'));
      resetFill($('undoBtn'));
      $('doneBtn').className = currentTargetId ? 'holdBtn' : 'holdBtn idle';
      $('undoBtn').className = todaysDone(d).length ? 'holdBtn' : 'holdBtn hidden';
      resetFill($('helpBtn'));
      $('helpBtn').className = 'holdBtn';
    }
  }

  // ---------- grandma's buttons: hold for 3 seconds ----------
  function holdSeconds() {
    var s = settings && settings.grandmaButton && settings.grandmaButton.holdSeconds;
    return s > 0 ? s : 3;
  }
  function startHold(btn, action) {
    if (holding) return;
    if (btn.className.indexOf('hidden') >= 0 || btn.className.indexOf('idle') >= 0) return;
    var secs = holdSeconds();
    var fill = btn.getElementsByTagName('span')[0];
    fill.style.webkitTransition = 'height ' + secs + 's linear';
    fill.style.transition = 'height ' + secs + 's linear';
    holding = btn;
    btn.className = 'holdBtn holding';
    holdTimer = setTimeout(function () {
      holdTimer = null;
      holding = null;
      action();
      render();
    }, secs * 1000);
  }
  function resetFill(btn) {
    var fill = btn.getElementsByTagName('span')[0];
    fill.style.webkitTransition = 'none';
    fill.style.transition = 'none';
  }
  function cancelHold() {
    if (!holding) return;
    clearTimeout(holdTimer);
    holdTimer = null;
    holding = null;
    render();
  }
  function wireHold(btn, action) {
    function down(e) { if (e && e.preventDefault) e.preventDefault(); startHold(btn, action); }
    btn.addEventListener('touchstart', down, false);
    btn.addEventListener('touchend', cancelHold, false);
    btn.addEventListener('touchcancel', cancelHold, false);
    btn.addEventListener('touchmove', function (e) {
      var t = e.touches && e.touches[0];
      if (!t) return;
      var rect = btn.getBoundingClientRect();
      if (t.clientX < rect.left || t.clientX > rect.right || t.clientY < rect.top || t.clientY > rect.bottom) cancelHold();
    }, false);
    // mouse, for testing on a computer
    btn.addEventListener('mousedown', down, false);
    btn.addEventListener('mouseup', cancelHold, false);
    btn.addEventListener('mouseleave', cancelHold, false);
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); }, false);
  }
  function wireButtons() {
    wireHold($('doneBtn'), function () { if (currentTargetId) markDone(currentTargetId); });
    wireHold($('undoBtn'), undoLast);
    wireHold($('helpBtn'), openHelp);
    $('helpClose').addEventListener('click', closeHelp, false);
    $('helpClose').addEventListener('touchend', function (e) { e.preventDefault(); closeHelp(); }, false);
  }

  // ---------- help page (long-press "?") ----------
  var helpTimer = null;
  function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function minToText(m) { return pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60); }
  function openHelp() {
    var s = settings || { meals: [] };
    var day = s.day || {};
    var win = day.mealWindowMinutes || 30;
    var bar = day.barMinutes > 0 ? day.barMinutes : 30;
    var rows = '';
    for (var i = 0; i < s.meals.length; i++) {
      var m = s.meals[i];
      var t = toMin(m.time), nb = toMin(m.notBefore);
      if (nb !== null && nb > t) t = nb;
      rows += '<tr><td>' + esc(m.name) + '</td><td>' + minToText(t) + ' Uhr</td></tr>';
    }
    var fetched = Number(load(STORE_FETCHED) || 0);
    var fetchedText = fetched ? (function (f) { return f.getDate() + '.' + (f.getMonth() + 1) + '. um ' + pad(f.getHours()) + ':' + pad(f.getMinutes()) + ' Uhr'; })(new Date(fetched)) : 'noch nie';
    var contact = s.texts && s.texts.helpContact ? '<p>' + esc(s.texts.helpContact) + '</p>' : '';
    $('helpBody').innerHTML =
      '<h2>Was ist das?</h2>' +
      '<p>Diese Uhr zeigt an, welche Mahlzeit als Nächstes kommt und wie lange es noch dauert. ' +
      'Etwa ' + (bar === 90 ? 'eineinhalb Stunden' : bar + ' Minuten') + ' vor dem Essen erscheint ein Balken, der sich langsam füllt. ' +
      'Wenn es so weit ist, erscheint das Bild der Mahlzeit. Dazwischen steht die Uhrzeit in Worten. Ab ' + esc(day.bedtime || '20:00') + ' Uhr heißt es „Guate Nacht!“.</p>' +
      '<h2>Essenszeiten</h2><table>' + rows + '</table>' +
      '<p class="small">„Jetzt gibt’s …“ bleibt ' + win + ' Minuten stehen.</p>' +
      '<p class="small">Fotos: ' + esc(load(STORE_PHOTO_STATUS) || 'noch nicht abgerufen') + '</p>' +
      '<h2>Bedienung</h2>' +
      '<p>Häkchen 3 Sekunden halten: Mahlzeit ist erledigt (zum Beispiel wenn auswärts gegessen wird). Pfeil 3 Sekunden halten: rückgängig.</p>' +
      '<h2>Impressum</h2>' +
      '<p>Private Uhr der Familie, keine Werbung, keine Daten über die Nutzer. Die Zeiten werden aus der Ferne von der Familie eingestellt.</p>' +
      '<p class="owner">Betreut von <b>droschaparty</b> · github.com/droschaparty</p>' + contact +
      '<p class="small">Einstellungen zuletzt geladen: ' + fetchedText + ' · Version ' + APP_VERSION + '</p>';
    $('help').className = '';
    clearTimeout(helpTimer);
    helpTimer = setTimeout(closeHelp, 2 * 60 * 1000);   // never leave it open: back to the clock after 2 minutes
  }
  function closeHelp() {
    clearTimeout(helpTimer);
    $('help').className = 'hidden';
  }

  // ---------- "it's running" dot: one step per second, one lap per minute ----------
  function tick() {
    // Moves only while there is a meal Oma might mark (review point 9); otherwise it rests at the top
    var sec = currentTargetId ? new Date().getSeconds() : 0;
    $('orbitDot').setAttribute('transform', 'rotate(' + (sec * 6) + ' 42 42)');
  }

  // ---------- fit the 1024x768 design to whatever screen it is on ----------
  function fit() {
    var w = window.innerWidth, h = window.innerHeight;
    var k = Math.min(w / 1024, h / 768);
    var st = $('stage');
    var x = Math.round((w - 1024 * k) / 2), y = Math.round((h - 768 * k) / 2);
    var tf = 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')';
    st.style.webkitTransform = tf;
    st.style.transform = tf;
  }

  // ---------- start ----------
  function start() {
    buildClockFace();
    wireButtons();
    loadStoredSettings();
    readPhotoSetup();
    fit();
    render();
    refreshSettings();
    syncPhotos();

    window.addEventListener('resize', fit, false);
    window.addEventListener('orientationchange', function () { setTimeout(fit, 300); }, false);
    // stop the page from scrolling or bouncing
    document.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });

    setInterval(render, 5000);
    setInterval(syncPhotos, PHOTO_SYNC_MS);
    tick();
    setInterval(tick, 1000);
    setInterval(refreshSettings, REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { render(); refreshSettings(); }
    }, false);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* fine without it */ });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, false);
  else start();
})();
