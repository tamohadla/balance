// Shows push notifications and opens their page. It has no fetch handler and caches
// nothing, so every page still loads from the network exactly as before.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'ADLATEX', {
      body: data.body || '',
      icon: './favicon-192.png?v=adlatex-2',
      badge: './favicon-192.png?v=adlatex-2',
      tag: data.tag,
      renotify: Boolean(data.tag),
      lang: 'ar',
      dir: 'rtl',
      data: { url: new URL(data.url || 'index.html', self.registration.scope).href },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || self.registration.scope;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => w.url.startsWith(self.registration.scope));
      if (open) {
        try {
          return await (await open.navigate(url))?.focus();
        } catch {
          // An uncontrolled window cannot be navigated from here; open a new one.
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
