const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const APP_ORIGIN = 'https://cw91020251212.github.io';

function loadFetchHandler(fetchImpl) {
  const listeners = {};
  const context = vm.createContext({
    Request,
    Response,
    URL,
    fetch: fetchImpl,
    caches: {
      open: async () => ({ put: async () => {} }),
      match: async () => null,
      keys: async () => [],
      delete: async () => true,
    },
    self: {
      location: { origin: APP_ORIGIN },
      clients: { claim: async () => {} },
      addEventListener: (name, handler) => { listeners[name] = handler; },
      skipWaiting: () => {},
    },
  });
  vm.runInContext(source, context);
  return listeners.fetch;
}

function runFetch(handler, request) {
  let responsePromise;
  handler({ request, respondWith: promise => { responsePromise = promise; } });
  return responsePromise;
}

test('page navigations bypass fresh HTTP cache entries', async () => {
  const calls = [];
  const handler = loadFetchHandler(async (...args) => {
    calls.push(args);
    return new Response('latest page');
  });
  const request = new Request(`${APP_ORIGIN}/Pure-reader-hk/`);
  Object.defineProperty(request, 'mode', { value: 'navigate' });

  const response = await runFetch(handler, request);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], request);
  assert.equal(calls[0][1].cache, 'reload');
  assert.equal(calls[0][0].url, request.url);
});

test('subresource requests keep their existing cache mode', async () => {
  const calls = [];
  const handler = loadFetchHandler(async (...args) => {
    calls.push(args);
    return new Response('resource');
  });
  const request = new Request(`${APP_ORIGIN}/Pure-reader-hk/assets/icon.png`);

  await runFetch(handler, request);

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], request);
  assert.equal(calls[0].length, 1);
});
