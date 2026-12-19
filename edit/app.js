/* Opas Uhr – Marvin's phone app. Talks only to Marvin's own Google script; holds no data itself.
   The script address and the editor key arrive once through the setup link (#url=...&key=...)
   and are kept on this phone only. */
(function () {
  'use strict';

  var STORE = 'opasUhrEdit.source';
  var MAX_PX = 1600;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var src = null;
  var data = null;

  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'on') for (var ev in attrs.on) e.addEventListener(ev, attrs.on[ev]);
      else if (attrs[k] !== false && attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  // ---------------------------------------------------------------- talking to the script
  function api(action, payload) {
    var req = payload === undefined
      ? fetch(src.url + '?action=' + action + '&key=' + encodeURIComponent(src.key) + '&t=' + Date.now())
      : fetch(src.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ key: src.key, action: action, data: payload }) });
    return req.then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.error) throw new Error(res.error === 'key' ? 'The key was not accepted. Open the setup link again.' : res.error);
      return res;
    });
  }
  function change(action, payload, okText) {
    return api(action, payload).then(function (res) {
      if (res && res.dates) { data = res; drawAll(); }
      toast(okText || 'Saved. The iPad shows it within 10 minutes.');
      return res;
    }).catch(function (err) { toast(err.message || 'No connection. Nothing was saved.', true); throw err; });
  }

  var toastTimer;
  function toast(text, bad) {
    var t = $('toast');
    t.textContent = text; t.className = bad ? 'error' : ''; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 5000 : 2800);
  }

  // ---------------------------------------------------------------- dates helpers
  function parseISO(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) : null; }
  function daysUntil(iso) { var t = parseISO(iso), n = parseISO(data.today); return t === null ? null : Math.round((t - n) / 864e5); }
  function nice(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? (+m[3]) + ' ' + MONTHS[m[2] - 1] + ' ' + m[1] : '';
  }
  function when(iso) {
    var d = daysUntil(iso);
    if (d === null) return '';
    return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d < 0 ? 'past' : 'in ' + d + ' days';
  }
  function setting(key) { var s = data.settings.filter(function (x) { return x.key === key; })[0]; return s ? s.value : ''; }
  function defShowFrom() { var v = Number(setting('showFromDays')); return isNaN(v) ? 10 : v; }
  function textFor(key, dflt) { var t = data.texts.filter(function (x) { return x.key === key; })[0]; return t && t.value ? t.value : dflt; }

  // Same rule as the clock: up to two dates inside their "show from" window, nearest first
  function onClockNow() {
    var soon = data.dates.filter(function (d) {
      if (!d.show || !d.next) return false;
      var n = daysUntil(d.next), from = d.showFrom === '' ? defShowFrom() : Number(d.showFrom);
      return n >= 0 && n <= from;
    }).sort(function (a, b) { return daysUntil(a.next) - daysUntil(b.next); }).slice(0, 2);
    return soon.map(function (d) {
      var n = daysUntil(d.next);
      return d.text + ' ' + (n === 0 ? textFor('today', 'heute') : n === 1 ? textFor('tomorrow', 'morgen') : textFor('inDays', 'in {n} Tagen').replace('{n}', n));
    });
  }

  // ---------------------------------------------------------------- drawing
  function drawAll() {
    var now = onClockNow(), oc = $('onClock');
    oc.textContent = '';
    var msgRow = data.texts.filter(function (x) { return x.key === 'message'; })[0];
    if (msgRow && msgRow.value) now.push(msgRow.value);
    if (now.length) { oc.appendChild(document.createTextNode('On the clock now: ')); oc.appendChild(el('b', { text: now.join('  ·  ') })); }
    else oc.textContent = 'No date on the clock right now.';
    drawMessage(); drawDates(); drawOutings(); drawPhotos(); drawMore();
  }

  // The free message is the "message" row of the Texts tab
  function drawMessage() {
    var row = data.texts.filter(function (x) { return x.key === 'message'; })[0];
    $('messageForm').hidden = !row;
    if (row && document.activeElement !== $('messageInput')) $('messageInput').value = row.value;
  }

  function toggle(checked, onChange) {
    var input = el('input', { type: 'checkbox', on: { change: function () { onChange(input.checked); } } });
    input.checked = checked;
    return el('label', { 'class': 'switch' }, [input, el('span')]);
  }

  function dateItem(d) {
    var sub = d.next ? nice(d.next) + ' · ' + when(d.next) : (d.rule ? '' : 'past');
    if (d.yearly) sub += ' · every year';
    var from = d.showFrom === '' ? defShowFrom() : Number(d.showFrom);
    if (d.show && d.next) sub += ' · shows ' + from + ' days before';
    return el('li', { 'class': d.show ? '' : 'off' }, [
      el('div', { 'class': 'main', on: { click: function () { editDate(d); } } }, [
        el('div', { 'class': 'title', text: d.text }), el('div', { 'class': 'sub', text: sub })
      ]),
      toggle(d.show, function (on) { change('saveDate', Object.assign({}, d, { show: on }), on ? 'Switched on.' : 'Switched off.'); })
    ]);
  }
  function byNext(a, b) { return (a.next || '9999') < (b.next || '9999') ? -1 : 1; }

  function drawDates() {
    var own = $('ownList'), hol = $('holidayList');
    own.textContent = ''; hol.textContent = '';
    data.dates.filter(function (d) { return !d.rule; }).sort(byNext).forEach(function (d) { own.appendChild(dateItem(d)); });
    data.dates.filter(function (d) { return d.rule; }).sort(byNext).forEach(function (d) { hol.appendChild(dateItem(d)); });
  }

  function mealName(v) {
    var m = data.meals.filter(function (x) { return x.id === v || x.name === v; })[0];
    return m ? m.name : v;
  }
  function drawOutings() {
    var list = $('outingList');
    list.textContent = '';
    data.outings.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (o) {
      list.appendChild(el('li', { 'class': o.past ? 'past' : '' }, [
        el('div', { 'class': 'main', on: { click: function () { editOuting(o); } } }, [
          el('div', { 'class': 'title', text: o.text + ' ' + mealName(o.meal) }),
          el('div', { 'class': 'sub', text: nice(o.date) + ' · ' + when(o.date) })
        ])
      ]));
    });
  }

  var thumbs = {};
  function drawPhotos() {
    var grid = $('photoGrid');
    grid.textContent = '';
    if (!data.photos.length) grid.appendChild(el('p', { 'class': 'hint', text: 'No photos yet.' }));
    data.photos.forEach(function (p) {
      var tile = el('div', { on: { click: function () {
        if (confirm('Remove this photo from the clock? It goes to the bin in your Google Drive.')) change('deletePhoto', { id: p.id }, 'Photo removed.');
      } } });
      grid.appendChild(tile);
      if (thumbs[p.id] && thumbs[p.id] !== 'data:,') tile.style.backgroundImage = 'url(' + thumbs[p.id] + ')';
    });
    loadThumbs();
  }
  // previews load one at a time, so the phone app stays quick
  var thumbQueue = false;
  function loadThumbs() {
    if (thumbQueue) return;
    var missing = data.photos.filter(function (p) { return !thumbs[p.id]; });
    if (!missing.length) return;
    thumbQueue = true;
    var p = missing[0];
    fetch(src.url + '?action=thumb&id=' + encodeURIComponent(p.id) + '&key=' + encodeURIComponent(src.key))
      .then(function (r) { return r.text(); })
      .then(function (b64) { thumbs[p.id] = b64 && b64.charAt(0) !== '{' ? 'data:image/jpeg;base64,' + b64 : 'data:,'; })
      .catch(function () { thumbs[p.id] = 'data:,'; })
      .then(function () {
        thumbQueue = false;
        var i = data.photos.indexOf(p), tile = $('photoGrid').children[i];
        if (tile && thumbs[p.id] !== 'data:,') tile.style.backgroundImage = 'url(' + thumbs[p.id] + ')';
        loadThumbs();
      });
  }

  function drawMore() {
    var mf = $('mealsForm'); mf.textContent = '';
    data.meals.forEach(function (m) {
      mf.appendChild(el('div', { 'class': 'row' }, [
        el('input', { type: 'text', 'class': 'wide', name: 'name_' + m.id, value: m.name, 'aria-label': 'Name' }),
        el('input', { type: 'time', name: 'time_' + m.id, value: m.time, 'aria-label': 'Time' })
      ]));
      if (m.notBefore) mf.appendChild(el('div', { 'class': 'row' }, [
        el('label', { text: m.name + ' never before' }),
        el('input', { type: 'time', name: 'nb_' + m.id, value: m.notBefore })
      ]));
    });
    mf.appendChild(el('button', { 'class': 'save', type: 'submit', text: 'Save meals' }));
    mf.onsubmit = function (e) {
      e.preventDefault();
      change('saveMeals', { meals: data.meals.map(function (m) {
        return { id: m.id, name: mf['name_' + m.id].value, time: mf['time_' + m.id].value, notBefore: m.notBefore ? mf['nb_' + m.id].value : '' };
      }) });
    };
    kvForm($('settingsForm'), data.settings, 'saveSettings', 'Save settings');
    kvForm($('textsForm'), data.texts.filter(function (x) { return x.key !== 'message'; }), 'saveTexts', 'Save texts');
  }
  function kvForm(form, list, action, label) {
    form.textContent = '';
    list.forEach(function (s) {
      var input;
      if (/^(dayStart|bedtime|photosFrom|photosUntil)$/.test(s.key)) input = el('input', { type: 'time', name: s.key, value: s.value });
      else if (s.key === 'photosOn') {
        input = el('select', { name: s.key }, [el('option', { value: 'yes', text: 'yes' }), el('option', { value: 'no', text: 'no' })]);
        input.value = s.value || 'yes';
      } else if (action === 'saveSettings') input = el('input', { type: 'number', inputmode: 'numeric', min: '0', name: s.key, value: s.value });
      else input = el('input', { type: 'text', 'class': 'wide', name: s.key, value: s.value, maxlength: '60' });
      form.appendChild(el('div', { 'class': 'row' }, [el('label', {}, [s.about || s.key, el('small', { text: action === 'saveTexts' ? '' : s.key })]), input]));
    });
    form.appendChild(el('button', { 'class': 'save', type: 'submit', text: label }));
    form.onsubmit = function (e) {
      e.preventDefault();
      var values = {};
      list.forEach(function (s) { values[s.key] = form[s.key].value; });
      change(action, { values: values });
    };
  }

  // ---------------------------------------------------------------- edit sheets
  function field(label, input) { return el('label', { 'class': 'field' }, [el('span', { text: label }), input]); }
  function openSheet(title, fields, onSave, onDelete) {
    var f = $('sheetForm');
    f.textContent = '';
    f.appendChild(el('h3', { text: title }));
    fields.forEach(function (x) { f.appendChild(x); });
    var btns = el('div', { 'class': 'buttons' });
    if (onDelete) btns.appendChild(el('button', { type: 'button', 'class': 'danger', text: 'Delete', on: { click: function () {
      if (confirm('Delete this?')) onDelete().then(close, function () {});
    } } }));
    btns.appendChild(el('button', { type: 'button', 'class': 'plain', text: 'Cancel', on: { click: close } }));
    btns.appendChild(el('button', { type: 'submit', 'class': 'primary', text: 'Save' }));
    f.appendChild(btns);
    f.onsubmit = function (e) { e.preventDefault(); onSave().then(close, function () {}); };
    var dlg = $('sheet');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    function close() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  }

  function editDate(d) {
    var isNew = !d, holiday = d && d.rule;
    d = d || { show: true, text: '', date: data.today, yearly: false, showFrom: '' };
    var text = el('input', { type: 'text', value: d.text, maxlength: '60', placeholder: 'e.g. Doktor, Marvin kommt', required: true });
    var date = el('input', { type: 'date', value: d.date || data.today, required: true });
    var yearly = el('input', { type: 'checkbox' }); yearly.checked = d.yearly;
    var show = el('input', { type: 'checkbox' }); show.checked = d.show;
    var from = el('input', { type: 'number', inputmode: 'numeric', min: '0', max: '365', value: d.showFrom, placeholder: String(defShowFrom()) });
    var fields = [field('Text on the clock', text)];
    if (holiday) fields.push(el('p', { 'class': 'hint', text: 'Next: ' + nice(d.next) + '. The date is worked out every year by itself.' }));
    else {
      fields.push(field('Date', date));
      fields.push(el('label', { 'class': 'check' }, [el('span', { text: 'Every year (birthdays)' }), el('span', { 'class': 'switch' }, [yearly, el('span')])]));
    }
    fields.push(field('Show it this many days before (empty = ' + defShowFrom() + ')', from));
    fields.push(el('label', { 'class': 'check' }, [el('span', { text: 'Show on the clock' }), el('span', { 'class': 'switch' }, [show, el('span')])]));
    openSheet(isNew ? 'New date' : 'Change date', fields, function () {
      return change('saveDate', { id: d.id, rule: d.rule, text: text.value, date: date.value, yearly: yearly.checked, showFrom: from.value, show: show.checked });
    }, isNew || holiday ? null : function () { return change('deleteDate', { id: d.id }, 'Deleted.'); });
    if (isNew) setTimeout(function () { text.focus(); }, 50);
  }

  function editOuting(o) {
    var isNew = !o;
    o = o || { date: data.today, meal: 'lunch', text: 'Heute im Gasthaus:' };
    var date = el('input', { type: 'date', value: o.date, required: true });
    var meal = el('select', {}, data.meals.map(function (m) { return el('option', { value: m.id, text: m.name }); }));
    meal.value = (data.meals.filter(function (m) { return m.id === o.meal || m.name === o.meal; })[0] || data.meals[1] || {}).id;
    var text = el('input', { type: 'text', value: o.text, maxlength: '60', required: true });
    openSheet(isNew ? 'New outing' : 'Change outing', [field('Day', date), field('Meal', meal), field('Small line above the meal', text)], function () {
      return change('saveOuting', { id: o.id, date: date.value, meal: meal.value, text: text.value });
    }, isNew ? null : function () { return change('deleteOuting', { id: o.id }, 'Deleted.'); });
  }

  // ---------------------------------------------------------------- photos: shrink on the phone, then upload one by one
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var k = Math.min(1, MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Could not read ' + file.name)); };
      img.src = url;
    });
  }
  function uploadFiles(files) {
    var list = Array.prototype.slice.call(files), done = 0, state = $('uploadState');
    state.hidden = false;
    function next() {
      if (!list.length) {
        state.hidden = true;
        return api('all').then(function (res) { data = res; drawAll(); toast(done + (done === 1 ? ' photo' : ' photos') + ' added.'); });
      }
      var f = list.shift();
      state.textContent = 'Uploading photo ' + (done + 1) + ' of ' + (done + 1 + list.length) + '…';
      return shrink(f).then(function (b64) { return api('uploadPhoto', { data: b64 }); }).then(function () { done++; return next(); });
    }
    next().catch(function (err) { state.hidden = true; toast(err.message || 'Upload failed.', true); });
  }

  // ---------------------------------------------------------------- start
  function showView(name) {
    ['dates', 'outings', 'photos', 'more', 'setup'].forEach(function (v) { $('view-' + v).hidden = v !== name; });
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) { b.className = b.getAttribute('data-view') === name ? 'on' : ''; });
  }
  function setupScreen(title, text) {
    $('setupTitle').textContent = title; $('setupText').textContent = text;
    $('tabs').hidden = true; showView('setup');
  }

  function readSource() {
    var h = window.location.hash, u = /[#&]url=([^&]+)/.exec(h), k = /[#&]key=([^&]+)/.exec(h);
    if (u && k) {
      src = { url: decodeURIComponent(u[1]), key: decodeURIComponent(k[1]) };
      try { localStorage.setItem(STORE, JSON.stringify(src)); } catch (e) {}
      // On the home screen app the link has done its job; in Safari it stays so "Add to Home Screen" keeps it
      if (window.navigator.standalone && history.replaceState) history.replaceState(null, '', window.location.pathname);
      return;
    }
    try { src = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { src = null; }
  }

  function start() {
    readSource();
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-view')); window.scrollTo(0, 0); });
    });
    document.querySelector('[data-new=date]').addEventListener('click', function () { editDate(null); });
    document.querySelector('[data-new=outing]').addEventListener('click', function () { editOuting(null); });
    $('messageForm').addEventListener('submit', function (e) {
      e.preventDefault();
      $('messageInput').blur();
      change('saveTexts', { values: { message: $('messageInput').value } }, $('messageInput').value ? 'Message saved. The iPad shows it within 10 minutes.' : 'Message removed.');
    });
    $('messageClear').addEventListener('click', function () {
      $('messageInput').value = '';
      change('saveTexts', { values: { message: '' } }, 'Message removed.');
    });
    $('photoInput').addEventListener('change', function () { if (this.files.length) uploadFiles(this.files); this.value = ''; });

    if (!src || !src.url || !src.key) {
      setupScreen('Open your setup link', 'This app needs the link from your Google script (run showLinks there). Open that link on this phone once.');
      return;
    }
    $('onClock').textContent = 'Loading…';
    api('all').then(function (res) {
      data = res;
      drawAll();
      if (!window.navigator.standalone && /iPhone|iPad/.test(navigator.userAgent) && window.location.hash) {
        toast('Tip: tap Share, then "Add to Home Screen".');
      }
    }).catch(function (err) {
      setupScreen('Can\'t reach the clock\'s Google script', (err && err.message) || 'Check the internet connection and try again.');
    });
  }

  start();
})();
