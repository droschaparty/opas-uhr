/* Opas Uhr. Plain ES5 so it runs on iOS 12 Safari (iPad Air 1).
   Times, meals, outings and appointments live in settings.json, not here. */
(function () {
  'use strict';

  var APP_VERSION = '4';            // bump together with version.txt to make the iPad reload new code
  var REFRESH_MS = 10 * 60 * 1000;  // look for new settings every 10 minutes
  var STALE_MS = 24 * 60 * 60 * 1000;
  var GLOW_MINUTES = 15;            // the meal circle glows during the last 15 minutes
  var STORE_SETTINGS = 'opasUhr.settings';
  var STORE_FETCHED = 'opasUhr.fetchedAt';
  var STORE_DONE = 'opasUhr.done';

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

  function getJSON(url, ok, fail) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url + (url.indexOf('?') < 0 ? '?' : '&') + 'nocache=' + new Date().getTime(), true);
    xhr.timeout = 20000;
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) ok(xhr.responseText); else if (fail) fail();
    };
    xhr.onerror = xhr.ontimeout = function () { if (fail) fail(); };
    xhr.send();
  }

  function refreshSettings() {
    getJSON('settings.json', function (text) {
      var s;
      try { s = JSON.parse(text); } catch (e) { return; } // a typo in the file: keep the last good copy
      if (!isValidSettings(s)) return;
      settings = s;
      store(STORE_SETTINGS, text);
      store(STORE_FETCHED, String(new Date().getTime()));
      render();
    });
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

  // ---------- what to show ----------
  function compute(d) {
    var s = settings || { meals: [], plans: [], appointments: [] };
    var dayCfg = s.day || {};
    var win = dayCfg.mealWindowMinutes || 45;
    var dayStart = toMin(dayCfg.start) || toMin('06:30');
    var bed = toMin(dayCfg.bedtime) || toMin('20:30');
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
    if (mins >= bed) period = 'night';

    var r = { period: period, showBar: true, fillPct: 0, target: null };
    var current = null, next = null;
    for (i = 0; i < meals.length; i++) {
      if (!current && mins >= meals[i].t && mins < meals[i].t + win) current = meals[i];
      if (!next && meals[i].t > mins) next = meals[i];
    }

    if (period === 'night') {
      r.leadIn = 'Schlafenszeit'; r.headline = 'Guate Nacht!'; r.icon = 'moon'; r.showBar = false;
    } else if (current) {
      r.target = current;
      r.leadIn = 'Jetzt gibt\u2019s'; r.headline = current.name; r.fillPct = 100; r.icon = current.id;
    } else {
      r.target = next;
      var start = dayStart;
      for (i = 0; i < allEnds.length; i++) if (allEnds[i] <= mins && allEnds[i] > start) start = allEnds[i];
      var end = next ? next.t : bed;
      var f = end > start ? (mins - start) / (end - start) : 1;
      r.fillPct = Math.max(6, Math.round(Math.max(0, Math.min(1, f)) * 100));
      r.leadIn = next ? 'Jetzt gibt\u2019s bald' : 'Bald ist';
      r.headline = next ? next.name : 'Schlafenszeit';
      r.icon = next ? next.id : 'moon';
      r.minsLeft = next ? next.t - mins : null;
    }

    // An outing Marvin planned replaces the small line above the meal
    var today = dayKey(d);
    if (r.target && s.plans) {
      for (i = 0; i < s.plans.length; i++) {
        if (s.plans[i].date === today && s.plans[i].meal === r.target.id && s.plans[i].text) r.leadIn = s.plans[i].text;
      }
    }

    // Grandma's line: next appointment
    r.apptText = '';
    if (s.appointments) {
      var todayUTC = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
      var best = null;
      for (i = 0; i < s.appointments.length; i++) {
        var a = s.appointments[i];
        var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.date || '');
        if (!p || !a.name) continue;
        var days = Math.round((Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3])) - todayUTC) / 864e5);
        if (days >= 0 && (!best || days < best.days)) best = { name: a.name, days: days };
      }
      if (best) {
        r.apptText = best.name + ' ' + (best.days === 0 ? 'heute' : best.days === 1 ? 'morgen' : 'in ' + best.days + ' Tagen');
      }
    }

    r.dayWord = DAYS[d.getDay()];
    r.periodWord = (period === 'morning' && h < 9) ? PERIOD_WORDS.early : PERIOD_WORDS[period];
    r.timeText = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' Uhr';
    r.dateText = DAYS[d.getDay()] + ', ' + d.getDate() + '. ' + MONTHS[d.getMonth()];
    r.hourDeg = (d.getHours() % 12) * 30 + d.getMinutes() * 0.5;
    return r;
  }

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

    var cls = 'theme-' + r.period + (r.showBar ? '' : ' nobar') + (r.fillPct >= 100 ? ' now' : '');
    var fetched = Number(load(STORE_FETCHED) || 0);
    if (!fetched || new Date().getTime() - fetched > STALE_MS) cls += ' stale';
    if (scr.className !== cls) scr.className = cls;

    setText('dayWord', r.dayWord);
    setText('periodWord', r.periodWord);
    setText('leadIn', r.leadIn);
    setText('headline', r.headline);
    setText('headlineFill', r.headline);
    setText('timeText', r.timeText);
    setText('dateText', r.dateText);
    setText('apptText', r.apptText);

    $('wordClip').style.width = r.fillPct + '%';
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

    // Keep the button pointed at the meal that is on screen
    currentTargetId = r.target ? r.target.id : null;
    if (!holding) {
      resetFill($('doneBtn'));
      resetFill($('undoBtn'));
      $('doneBtn').className = currentTargetId ? 'holdBtn' : 'holdBtn hidden';
      $('undoBtn').className = todaysDone(d).length ? 'holdBtn' : 'holdBtn hidden';
    }
  }

  // ---------- grandma's buttons: hold for 3 seconds ----------
  function holdSeconds() {
    var s = settings && settings.grandmaButton && settings.grandmaButton.holdSeconds;
    return s > 0 ? s : 3;
  }
  function startHold(btn, action) {
    if (holding) return;
    if (btn.className.indexOf('hidden') >= 0) return;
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
  }

  // ---------- "it's running" dot: one step per second, one lap per minute ----------
  function tick() {
    var sec = new Date().getSeconds();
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
    fit();
    render();
    refreshSettings();

    window.addEventListener('resize', fit, false);
    window.addEventListener('orientationchange', function () { setTimeout(fit, 300); }, false);
    // stop the page from scrolling or bouncing
    document.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });

    setInterval(render, 15000);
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
