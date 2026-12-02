// Unsent moved from /files/ to /unsent/. Browsers that installed the old app keep showing its offline copy
// here until its service worker is replaced; this one replaces it, clears the old app's caches, sends
// open tabs to the same page at the new address, and unregisters itself.
// Caches belong to the whole origin (bowo-prasetyo.github.io), and the app at /unsent/ uses the same
// "file-studio-" names, so a cache is deleted only if what it holds is under /files/.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var names = (await caches.keys()).filter(function (k) { return k.indexOf('file-studio-') === 0; });
    for (var i = 0; i < names.length; i++) {
      var requests = await (await caches.open(names[i])).keys();
      var old = requests.some(function (r) { return new URL(r.url).pathname.indexOf('/files/') === 0; });
      if (old) await caches.delete(names[i]);
    }
    var tabs = await self.clients.matchAll({ type: 'window' });
    await Promise.all(tabs.map(function (tab) {
      var url = new URL(tab.url);
      url.pathname = url.pathname.replace(/^\/files(\/|$)/, '/unsent/');
      return tab.navigate(url.href).catch(function () {});
    }));
    await self.registration.unregister();
  })());
});
