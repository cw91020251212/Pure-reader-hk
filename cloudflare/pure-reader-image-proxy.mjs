const APP_ORIGIN = 'https://cw91020251212.github.io';
const IMAGE_HOST = 'imgs.gotrip.hk';
const DEFAULT_AVATAR_URL = 'https://www.gotrip.hk/wp-content/themes/look-child/assets/images/default_avatar.jpg';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function corsHeaders(origin) {
  const headers = new Headers({
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'no-store',
  });
  if (origin === APP_ORIGIN) headers.set('Access-Control-Allow-Origin', APP_ORIGIN);
  return headers;
}

function textResponse(status, message, origin) {
  const headers = corsHeaders(origin);
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  return new Response(message, { status, headers });
}

function validImageUrl(value) {
  if (!value || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (value === DEFAULT_AVATAR_URL) return url;
    if (url.protocol !== 'https:' || url.hostname !== IMAGE_HOST || url.port ||
        url.username || url.password || url.hash || url.search ||
        !/^\/wp-content\/uploads\/.+\.(?:jpe?g|png|webp|gif)$/i.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

function matchesImageSignature(type, bytes) {
  if (type === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => bytes[i] === value);
  if (type === 'image/webp') return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
  if (type === 'image/gif') {
    const signature = String.fromCharCode(...bytes.subarray(0, 6));
    return signature === 'GIF87a' || signature === 'GIF89a';
  }
  return false;
}

async function readLimitedBody(body) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function handleRequest(request, upstreamFetch = fetch) {
  const origin = request.headers.get('Origin');
  if (origin !== APP_ORIGIN) return textResponse(403, 'Forbidden', origin);

  if (request.method === 'OPTIONS') {
    const headers = corsHeaders(origin);
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Max-Age', '600');
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'GET') return textResponse(405, 'Method not allowed', origin);

  const requestUrl = new URL(request.url);
  const values = requestUrl.searchParams.getAll('url');
  const imageUrl = values.length === 1 ? validImageUrl(values[0]) : null;
  if (!imageUrl) return textResponse(403, 'Image URL not allowed', origin);

  try {
    const upstream = await upstreamFetch(imageUrl.href, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'image/jpeg,image/png,image/webp,image/gif' },
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) return textResponse(502, 'Image source unavailable', origin);

    const type = (upstream.headers.get('Content-Type') || '').split(';', 1)[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(type)) return textResponse(415, 'Unsupported image type', origin);
    const declaredLength = Number(upstream.headers.get('Content-Length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      await upstream.body?.cancel();
      return textResponse(413, 'Image too large', origin);
    }

    const bytes = await readLimitedBody(upstream.body);
    if (!bytes) return textResponse(413, 'Image too large', origin);
    if (!matchesImageSignature(type, bytes)) return textResponse(415, 'Invalid image data', origin);

    const headers = corsHeaders(origin);
    headers.set('Access-Control-Allow-Origin', APP_ORIGIN);
    headers.set('Content-Type', type);
    headers.set('Content-Length', String(bytes.byteLength));
    headers.set('Cache-Control', 'public, max-age=3600');
    return new Response(bytes, { status: 200, headers });
  } catch {
    return textResponse(502, 'Image source unavailable', origin);
  }
}

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
