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

test('approved GoTrip JPEG is returned with app-only CORS and unchanged bytes', async () => {
  const worker = await loadWorker();
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  let requestedUrl = '';
  let redirectMode = '';

  const response = await worker.handleRequest(proxyRequest(), async (url, options) => {
    requestedUrl = String(url);
    redirectMode = options.redirect;
    return new Response(jpeg, {
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpeg.length) },
    });
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), APP_ORIGIN);
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(requestedUrl, IMAGE_URL);
  assert.equal(redirectMode, 'manual');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), jpeg);
});

test('unapproved hosts and paths are rejected before any network request', async () => {
  const worker = await loadWorker();
  let fetched = false;

  for (const url of [
    'https://attacker.example/image.jpg',
    'http://imgs.gotrip.hk/wp-content/uploads/image.jpg',
    'https://imgs.gotrip.hk/private/image.jpg',
    'https://imgs.gotrip.hk/wp-content/uploads/image.svg',
    'https://www.gotrip.hk/wp-content/themes/look-child/assets/images/other.jpg',
    'https://www.gotrip.hk/wp-content/themes/look-child/assets/images/default_avatar.jpg?x=1',
    'https://www.gotrip.hk:443/wp-content/themes/look-child/assets/images/default_avatar.jpg',
    'https://WWW.GOTRIP.HK/wp-content/themes/look-child/assets/images/default_avatar.jpg',
  ]) {
    const response = await worker.handleRequest(proxyRequest(url), async () => {
      fetched = true;
      return new Response('unexpected');
    });
    assert.equal(response.status, 403);
  }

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
