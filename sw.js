// غيّر رقم النسخة ده كل ما تستبدل صورة أو فيديو أو أغنية عشان الموبايل ينزّل الجديد
const VERSION = 'v1';
const CACHE = 'zaki-' + VERSION;
const PRECACHE = ['photo1.jpg','photo2.jpg','photo3.jpg','photo4.jpg','pop.mp3'];
const inflight = new Set();

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.allSettled(PRECACHE.map(u => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('zaki-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function keyOf(url) { return url.origin + url.pathname; }

// الفيديو والصوت بيتطلبوا على أجزاء (Range)، فلو الملف متخزن بنقطّع منه الجزء المطلوب
async function serveRange(req, res) {
  const range = req.headers.get('range');
  if (!range) return res;
  const buf = await res.arrayBuffer();
  const len = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return new Response(buf, { status: 200, headers: res.headers });
  let start, end;
  if (m[1] === '' && m[2] !== '') { start = Math.max(len - parseInt(m[2], 10), 0); end = len - 1; }
  else { start = m[1] ? parseInt(m[1], 10) : 0; end = m[2] ? parseInt(m[2], 10) : len - 1; }
  if (start >= len) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + len } });
  end = Math.min(end, len - 1);
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream',
      'Content-Length': String(end - start + 1),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + len,
      'Accept-Ranges': 'bytes'
    }
  });
}

// لو أول مرة والمتصفح طلب جزء بس، بنحمّل الملف كامل في الخلفية بعد شوية عشان نخزنه
function cacheFullLater(e, url) {
  const k = keyOf(url);
  if (inflight.has(k)) return;
  inflight.add(k);
  const job = (async () => {
    await new Promise(r => setTimeout(r, 8000));
    try {
      const r = await fetch(k);
      if (r.status === 200) await (await caches.open(CACHE)).put(k, r);
    } catch (_) {}
    inflight.delete(k);
  })();
  try { e.waitUntil(job); } catch (_) {}
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const key = keyOf(url);

  // الصفحة نفسها: تفتح من المخزن بسرعة وتتحدّث في الخلفية (التحديث بيظهر في الفتحة اللي بعدها)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(key);
      const net = fetch(req).then(r => { if (r.ok) cache.put(key, r.clone()); return r; }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || Response.error();
    })());
    return;
  }

  // باقي الملفات (صور، فيديو، أغاني): من المخزن لو موجودة، وإلا من النت ونخزنها
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key);
    if (hit) return serveRange(req, hit);
    const res = await fetch(req);
    if (res.status === 200) { cache.put(key, res.clone()); }
    else if (res.status === 206) { cacheFullLater(e, url); }
    return res;
  })());
});
