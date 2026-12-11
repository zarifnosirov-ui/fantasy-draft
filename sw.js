// Service worker: приложение открывается сразу и без интернета (сначала сеть, без сети — кэш),
// показывает push-уведомления, которые присылает облачная функция через Firebase Cloud Messaging.
const CACHE = 'fd-v1';
const SHELL = [
  './', 'index.html', 'config.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'app/styles.css', 'app/main.js', 'app/fb.js', 'app/store.js', 'app/ui.js',
  'app/screens/start.js', 'app/screens/draft.js', 'app/screens/tour.js', 'app/screens/team.js', 'app/screens/players.js',
  'app/screens/league.js', 'app/screens/tx.js', 'app/screens/more.js', 'app/screens/admin.js',
  'domain/settings.js', 'domain/time.js', 'domain/draft.js', 'domain/scoring.js', 'domain/lineup.js', 'domain/schedule.js', 'domain/transactions.js',
  'vendor/firebase.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('fd-') && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { data: { body: e.data && e.data.text() } }; }
  const n = d.notification || {}, data = d.data || {};
  e.waitUntil(self.registration.showNotification(data.title || n.title || 'Драфт-лига', {
    body: data.body || n.body || '', tag: data.tag || 'league', renotify: true,
    icon: 'icon-192.png', badge: 'icon-192.png', data: { url: data.url || '#/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(self.registration.scope + (e.notification.data?.url || '#/')).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.registration.scope) && 'focus' in c) { c.navigate?.(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
