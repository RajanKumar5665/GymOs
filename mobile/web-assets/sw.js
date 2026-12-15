// Never store private member data, photos, API responses or invitation URLs.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><meta name="viewport" content="width=device-width"><title>GymOS</title><main style="font:18px system-ui;padding:2rem;color:#10231d"><h1>GymOS</h1><p>Connect to the internet to open your membership and check in.</p><a href="/member-app/">Try again</a></main>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
        ),
    ),
  );
});
