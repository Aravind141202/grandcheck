// Service worker: makes the app installable, keeps it working with no network,
// and receives a bank SMS shared from the phone without sending it to any server.
const CACHE = 'grandcheck-v12';
const FILES = ['/', '/index.html', '/css/style.css', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png',
  ...['app', 'parse', 'rules', 'clocks', 'kit', 'safety', 'explain', 'progress', 'aifields', 'ai', 'commands', 'guided', 'demo', 'voice'].map(n => `/js/${n}.js`)];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // AI answers are never saved
  // Android "Share → GrandCheck": read the text here and pass it on after "#", which stays on the phone.
  if (e.request.method === 'POST' && url.pathname === '/share') {
    e.respondWith(e.request.formData().then(form => {
      const text = [form.get('title'), form.get('text'), form.get('url')].filter(Boolean).join(' ');
      return Response.redirect(`/#sms=${encodeURIComponent(text.slice(0, 1000))}`, 303);
    }));
    return;
  }
  if (e.request.method !== 'GET') return;
  // Network first, so updates arrive; the saved copy is used when offline.
  e.respondWith(fetch(e.request)
    .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; })
    .catch(() => caches.match(e.request).then(hit => hit || caches.match('/index.html'))));
});
