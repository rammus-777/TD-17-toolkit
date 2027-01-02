/* =====================================================================
   sw.js — the service worker (offline support)
   ---------------------------------------------------------------------
   A service worker is a small script the browser keeps running in the
   background for this site. This one keeps a copy of every app file, so
   the Toolkit opens and works with no internet (in a basement rehearsal
   room, on a plane …).

   STRATEGY: "network first, copy as backup"
   - Online: fetch the newest file, use it, and refresh the stored copy.
     So updates show up on the next load without any "update" button.
   - Offline (or the network takes over 3 s): use the stored copy.

   The file list and VERSION below are written by tools/update_sw.py.
   A new VERSION makes the browser install a fresh copy of everything.
   Your practice data is NOT stored here (it lives in the browser's
   storage), so updates never touch it.
   ===================================================================== */

// BEGIN FILES (written by tools/update_sw.py, don't edit by hand)
const VERSION = '38be9b6bb0ab';
const FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "js/core/audio.js",
  "js/core/audiofile.js",
  "js/core/bpm.js",
  "js/core/kit.js",
  "js/core/kits.js",
  "js/core/media.js",
  "js/core/meters.js",
  "js/core/metronome.js",
  "js/core/notation.js",
  "js/core/oneshot.js",
  "js/core/percussion.js",
  "js/core/poly.js",
  "js/core/practice.js",
  "js/core/recorded.js",
  "js/core/render.js",
  "js/core/spoken.js",
  "js/core/storage.js",
  "js/core/tempomap.js",
  "js/core/transport.js",
  "js/core/zip.js",
  "js/main.js",
  "js/modules/data/view.js",
  "js/modules/finder/catalog.js",
  "js/modules/finder/detect.js",
  "js/modules/finder/library.js",
  "js/modules/finder/panel.js",
  "js/modules/home/view.js",
  "js/modules/log/view.js",
  "js/modules/rhythm/view.js",
  "js/modules/rudiments/data.js",
  "js/modules/rudiments/hybrids.js",
  "js/modules/rudiments/view.js",
  "js/modules/scanner/align.js",
  "js/modules/scanner/chart.js",
  "js/modules/scanner/chartplayer.js",
  "js/modules/scanner/marks.js",
  "js/modules/scanner/pdf.js",
  "js/modules/scanner/read.js",
  "js/modules/scanner/road.js",
  "js/modules/scanner/roadpanel.js",
  "js/modules/scanner/scan.worker.js",
  "js/modules/scanner/staves.js",
  "js/modules/scanner/view.js",
  "js/modules/scanner/words.js",
  "js/modules/songs/drumedit.js",
  "js/modules/songs/drumscore.js",
  "js/modules/songs/ghosts.js",
  "js/modules/songs/lookup.js",
  "js/modules/songs/meterpanel.js",
  "js/modules/songs/player.js",
  "js/modules/songs/scorelayer.js",
  "js/modules/songs/secondlook.js",
  "js/modules/songs/separate.js",
  "js/modules/songs/separate.worker.js",
  "js/modules/songs/spotify.js",
  "js/modules/songs/transcribe-core.js",
  "js/modules/songs/transcribe.worker.js",
  "js/modules/songs/view.js",
  "js/modules/songs/wave.js",
  "js/modules/sounds/view.js",
  "js/modules/techniques/data.js",
  "js/modules/techniques/feet.js",
  "js/modules/techniques/view.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/icon.svg",
  "vendor/demucs-web/constants.js",
  "vendor/demucs-web/fft.js",
  "vendor/demucs-web/index.js",
  "vendor/demucs-web/processor.js",
  "vendor/signalsmith/SignalsmithStretch.mjs",
  "vendor/vexflow-bravura.js",
  "sounds/percussion/agogoHigh.flac",
  "sounds/percussion/agogoLow.flac",
  "sounds/percussion/bongoHigh.flac",
  "sounds/percussion/bongoLow.flac",
  "sounds/percussion/cabasa.flac",
  "sounds/percussion/claves.flac",
  "sounds/percussion/congaHigh.flac",
  "sounds/percussion/congaLow.flac",
  "sounds/percussion/congaMute.ogg",
  "sounds/percussion/congaSlap.flac",
  "sounds/percussion/cowbell.flac",
  "sounds/percussion/cuicaMute.ogg",
  "sounds/percussion/cuicaOpen.ogg",
  "sounds/percussion/guiroLong.flac",
  "sounds/percussion/guiroShort.flac",
  "sounds/percussion/hits.json",
  "sounds/percussion/maracas.flac",
  "sounds/percussion/shaker.flac",
  "sounds/percussion/tambourine.flac",
  "sounds/percussion/timbaleHigh.flac",
  "sounds/percussion/timbaleLow.flac",
  "sounds/percussion/triangle.flac",
  "sounds/percussion/triangleMute.flac",
  "sounds/percussion/tumba.ogg",
  "sounds/percussion/vibraslap.flac",
  "sounds/percussion/woodblockHigh.flac",
  "sounds/percussion/woodblockLow.flac",
  "sounds/voice/hits.json",
  "sounds/voice/left-backstick.ogg",
  "sounds/voice/left-buzz.ogg",
  "sounds/voice/left-drag.ogg",
  "sounds/voice/left-flam.ogg",
  "sounds/voice/left-malf.ogg",
  "sounds/voice/left-sweep.ogg",
  "sounds/voice/left.ogg",
  "sounds/voice/right-backstick.ogg",
  "sounds/voice/right-buzz.ogg",
  "sounds/voice/right-drag.ogg",
  "sounds/voice/right-flam.ogg",
  "sounds/voice/right-malf.ogg",
  "sounds/voice/right-sweep.ogg",
  "sounds/voice/right.ogg"
];
// END FILES

const CACHE = 'toolkit-' + VERSION;

// Install: download and store every app file.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

// Activate: delete copies from older versions, take over open pages.
// The Acoustic kit isn't in FILES (it's only fetched when you choose it), so
// its stored copy moves along. Otherwise an update would take it away, and you'd
// only notice once you were offline.
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const now = await caches.open(CACHE);
    for (const key of await caches.keys()) {
      if (!key.startsWith('toolkit-') || key === CACHE) continue;
      const old = await caches.open(key);
      for (const req of await old.keys()) {
        if (req.url.includes('/sounds/acoustic/') && !await now.match(req)) await now.put(req, await old.match(req));
      }
      await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// Fetch: network first with a 3-second limit, stored copy as backup.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;   // leave other sites alone
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([
        fetch(req),
        new Promise((_, fail) => setTimeout(() => fail(new Error('slow')), 3000))
      ]);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) ||
             (req.mode === 'navigate' && await cache.match('./')) ||
             Response.error();
    }
  })());
});
