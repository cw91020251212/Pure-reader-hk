const assert = require('node:assert/strict');
const test = require('node:test');

const APP_ORIGIN = 'https://cw91020251212.github.io';
const WORKER_ORIGIN = 'https://purereader-image-proxy.buspulse-hk.workers.dev';
const IMAGE_URL = 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg';

async function loadWorker() {
  return import('../cloudflare/pure-reader-image-proxy.mjs');
}

function proxyRequest(url = IMAGE_URL, origin = APP_ORIGIN) {
  const endpoint = new URL(WORKER_ORIGIN);
  endpoint.searchParams.set('url', url);
  return new Request(endpoint, { headers: { Origin: origin } });
}

test('an eZone CDN JPEG with a query string is returned through the shared proxy', async () => {
  const worker = await loadWorker();
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const source = 'https://resource02.ulifestyle.com.hk/ulcms/content/article/image/w600/2026/12/photo.jpg?width=600&token=sample';
  let requestedUrl = '';
  let redirectMode = '';

  const response = await worker.handleRequest(proxyRequest(source), async (url, options) => {
    requestedUrl = String(url);
    redirectMode = options.redirect;
    return new Response(jpeg, {
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpeg.length) },
    });
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), APP_ORIGIN);
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(requestedUrl, source);
  assert.equal(redirectMode, 'manual');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), jpeg);
});

test('unsafe schemes, local/IP targets, nonstandard ports, credentials, and fragments are rejected before fetching', async () => {
  const worker = await loadWorker();
  let fetched = false;

  for (const url of [
    'http://imgs.gotrip.hk/wp-content/uploads/image.jpg',
    'file:///etc/passwd',
    'https://127.0.0.1/image.jpg',
    'https://192.168.1.2/image.jpg',
    'https://[::1]/image.jpg',
    'https://localhost/image.jpg',
    'https://image.local/image.jpg',
    'https://metadata.google.internal/computeMetadata/v1/image.jpg',
    'https://cdn.example.net:8443/image.jpg',
    'https://user:pass@cdn.example.net/image.jpg',
    'https://cdn.example.net/image.jpg#fragment',
  ]) {
    const response = await worker.handleRequest(proxyRequest(url), async () => {
      fetched = true;
      return new Response('unexpected');
    });
    assert.equal(response.status, 403);
  }

  assert.equal(fetched, false);
});

test('rate limits proxy requests by Cloudflare client IP before fetching the source', async () => {
  const worker = await loadWorker();
  let fetched = false;
  let rateLimitKey = '';
  const request = new Request(`${WORKER_ORIGIN}/?url=${encodeURIComponent(IMAGE_URL)}`, {
    headers: { Origin: APP_ORIGIN, 'CF-Connecting-IP': '203.0.113.9' },
  });
  const response = await worker.handleRequest(request, async () => {
    fetched = true;
    return new Response('unexpected');
  }, { limit: async ({ key }) => { rateLimitKey = key; return { success: false }; } });

  assert.equal(response.status, 429);
  assert.equal(rateLimitKey, '203.0.113.9');
  assert.equal(fetched, false);
});

test('the single GoTrip default author avatar is allowed', async () => {
  const worker = await loadWorker();
  const avatar = 'https://www.gotrip.hk/wp-content/themes/look-child/assets/images/default_avatar.jpg';
  const response = await worker.handleRequest(proxyRequest(avatar), async () =>
    new Response(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'Content-Type': 'image/jpeg' } })
  );
  assert.equal(response.status, 200);
});

test('foreign origins, redirects, and non-raster responses are rejected', async () => {
  const worker = await loadWorker();
  let fetched = false;

  const foreign = await worker.handleRequest(proxyRequest(IMAGE_URL, 'https://evil.example'), async () => {
    fetched = true;
    return new Response('unexpected');
  });
  assert.equal(foreign.status, 403);
  assert.equal(fetched, false);

  const redirected = await worker.handleRequest(proxyRequest(), async () =>
    new Response(null, { status: 302, headers: { Location: 'https://attacker.example/x.jpg' } })
  );
  assert.equal(redirected.status, 502);

  const html = await worker.handleRequest(proxyRequest(), async () =>
    new Response('<html>no image</html>', { headers: { 'Content-Type': 'text/html' } })
  );
  assert.equal(html.status, 415);
});

test('oversized bodies and invalid image signatures are rejected', async () => {
  const worker = await loadWorker();
  const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
  oversized.set([0xff, 0xd8, 0xff]);
  const tooLarge = await worker.handleRequest(proxyRequest(), async () =>
    new Response(oversized, { headers: { 'Content-Type': 'image/jpeg' } })
  );
  assert.equal(tooLarge.status, 413);

  const falseJpeg = await worker.handleRequest(proxyRequest(), async () =>
    new Response(Uint8Array.from([0x00, 0x01, 0x02]), { headers: { 'Content-Type': 'image/jpeg' } })
  );
  assert.equal(falseJpeg.status, 415);
});
