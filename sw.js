/* Keeps the page available when the internet is down: always try the network first,
   fall back to the last saved copy. Settings are saved separately by clock.js. */
var CACHE = 'opas-uhr-v11';
var PHOTO_CACHE = 'opas-photos'; // family photos saved by clock.js: never delete
var FILES = [
  './',
  'index.html',
  'style.css',
  'clock.js',
  'icon-180.png',
  'fonts/atkinson-hyperlegible-latin-400-normal.woff2',
  'fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  'fonts/atkinson-hyperlegible-latin-400-normal.woff',
  'fonts/atkinson-hyperlegible-latin-700-normal.woff'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== PHOTO_CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || req.url.indexOf('nocache=') >= 0 || req.url.indexOf(self.location.origin) !== 0) return; // settings + version checks go straight to the network
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || caches.match('index.html');
      });
    })
  );
});
