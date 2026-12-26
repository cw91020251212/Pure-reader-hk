const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function extractBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return html.slice(start, end);
}

test('only GoTrip upload images are routed through the dedicated proxy', () => {
  const helper = extractBetween(
    '        function imageUrlForEmbedding(src) {',
    '        async function preloadImagesForOffline(root) {'
  );
  const app = vm.createContext({ URL, IMAGE_PROXY_BASE_URL: 'https://purereader-image-proxy.buspulse-hk.workers.dev/', location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' } });
  vm.runInContext(`${helper}\nglobalThis.imageUrlForEmbedding = imageUrlForEmbedding;`, app);

  const source = 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg';
  const routed = app.imageUrlForEmbedding(source);
  assert.equal(new URL(routed).origin, 'https://purereader-image-proxy.buspulse-hk.workers.dev');
  assert.equal(new URL(routed).searchParams.get('url'), source);
  assert.equal(app.imageUrlForEmbedding('https://other.example/image.jpg'), 'https://other.example/image.jpg');
  assert.equal(app.imageUrlForEmbedding('https://imgs.gotrip.hk/private/image.jpg'), 'https://imgs.gotrip.hk/private/image.jpg');
});

test('preloading fetches GoTrip image bytes through the proxy and embeds them in the article', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  const source = 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg';
  const image = {
    dataset: {},
    isConnected: true,
    attributes: { src: source, srcset: 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/small.jpg 1x' },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
  };
  const calls = [];
  const app = vm.createContext({
    URL,
    location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' },
    fetch: async (url, options) => {
      calls.push({ url: String(url), options });
      return { ok: true, blob: async () => ({ type: 'image/jpeg' }) };
    },
    blobToDataURL: async () => 'data:image/jpeg;base64,QUJD',
  });
  vm.runInContext(`${preparation}\nglobalThis.preload = preloadImagesForOffline;`, app);

  await app.preload({ querySelectorAll: () => [image] });

  assert.equal(new URL(calls[0].url).origin, 'https://purereader-image-proxy.buspulse-hk.workers.dev');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(image.attributes.src, 'data:image/jpeg;base64,QUJD');
  assert.equal(image.attributes.srcset, undefined);
  assert.equal(image.dataset.imageEmbedded, '1');
});

test('share button stays disabled until background image preparation completes', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  let finishPreparation;
  const pendingPreparation = new Promise(resolve => { finishPreparation = resolve; });
  const label = { textContent: '分享' };
  const button = { dataset: {}, disabled: false, querySelector: () => label };
  const app = vm.createContext({
    URL,
    location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' },
    document: { getElementById: () => button },
    console: { error() {} },
  });
  vm.runInContext(`${preparation}\nglobalThis.prepare = prepareArticleImagesForSharing;`, app);
  app.preloadImagesForOffline = () => pendingPreparation;

  const pending = app.prepare({});
  assert.equal(button.disabled, true);
  assert.match(label.textContent, /準備圖片/);
  finishPreparation();
  await pending;
  assert.equal(button.disabled, false);
  assert.equal(label.textContent, '分享');
});

function makeShareApp(preparing) {
  const shareButton = { disabled: false, querySelector: () => ({ textContent: '分享檔案' }) };
  const sharedFiles = [];
  const toasts = [];
  const context = vm.createContext({
    File,
    console: { error() {} },
    document: { getElementById: () => shareButton },
    contentArea: { querySelectorAll: () => [] },
    navigator: {
      canShare: ({ files }) => files.length === 1,
      share: ({ files }) => { sharedFiles.push(files[0]); return Promise.resolve(); },
    },
    articleImagesPreparing: preparing,
    articleTitle: '测试文章',
    buildExportHTML: () => '<img src="data:image/jpeg;base64,QUJD">',
    currentArticleUrl: 'https://example.com/article',
    exportFileName: () => 'article.html',
    showShareToast: (message, isError) => toasts.push({ message, isError }),
  });
  const shareCode = extractBetween(
    '        async function shareArticle() {',
    '        // 輕量提示條'
  );
  vm.runInContext(`${shareCode}\nglobalThis.runShareArticle = shareArticle;`, context);
  return { context, sharedFiles, toasts };
}

test('share is postponed while original images are still being embedded', async () => {
  const app = makeShareApp(true);
  await app.context.runShareArticle();
  assert.equal(app.sharedFiles.length, 0);
  assert.match(app.toasts[0].message, /準備/);
});

test('once preparation finishes, share synchronously packages the embedded HTML file', async () => {
  const app = makeShareApp(false);
  const pending = app.context.runShareArticle();
  assert.equal(app.sharedFiles.length, 1, 'navigator.share is called before the first await');
  assert.match(await app.sharedFiles[0].text(), /data:image\/jpeg;base64,QUJD/);
  await pending;
});
