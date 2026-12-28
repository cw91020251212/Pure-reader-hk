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

test('all cross-origin HTTPS article images use the shared proxy regardless of CDN', () => {
  const helper = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        function fetchImageForEmbedding(src) {'
  );
  const app = vm.createContext({ URL, IMAGE_PROXY_BASE_URL: 'https://purereader-image-proxy.buspulse-hk.workers.dev/', location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/', origin: 'https://cw91020251212.github.io' } });
  vm.runInContext(`${helper}\nglobalThis.imageUrlForEmbedding = imageUrlForEmbedding;`, app);

  for (const source of [
    'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg',
    'https://resource02.ulifestyle.com.hk/ulcms/content/article/image/w600/2026/12/story.jpg',
    'https://cdn.example.net/image?id=42&format=webp&token=sample',
  ]) {
    const routed = app.imageUrlForEmbedding(source);
    assert.equal(new URL(routed).origin, 'https://purereader-image-proxy.buspulse-hk.workers.dev');
    assert.equal(new URL(routed).searchParams.get('url'), source);
  }
  const sameOrigin = 'https://cw91020251212.github.io/Pure-reader-hk/assets/test.jpg';
  assert.equal(app.imageUrlForEmbedding(sameOrigin), sameOrigin);
});

test('preloading fetches eZone CDN image bytes through the shared proxy and embeds them in the article', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  const source = 'https://resource02.ulifestyle.com.hk/ulcms/content/article/image/w600/2026/12/story.jpg';
  const image = {
    dataset: {},
    isConnected: true,
    attributes: { src: source, srcset: 'https://resource02.ulifestyle.com.hk/ulcms/content/article/image/w600/2026/12/small.jpg 1x' },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    closest() { return null; },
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

test('old failed-image markers do not prevent retrying and embedding the image', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  const image = {
    dataset: { imagePreloaded: '1', imageEmbedFailed: '1' },
    isConnected: true,
    attributes: { src: 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg' },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === 'data-image-embed-failed') delete this.dataset.imageEmbedFailed;
    },
    closest() { return null; },
  };
  const app = vm.createContext({
    URL,
    location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' },
    fetch: async () => ({ ok: true, blob: async () => ({ type: 'image/jpeg' }) }),
    blobToDataURL: async () => 'data:image/jpeg;base64,QUJD',
  });
  vm.runInContext(`${preparation}\nglobalThis.preload = preloadImagesForOffline;`, app);
  await app.preload({ querySelectorAll: () => [image] });
  assert.equal(image.attributes.src, 'data:image/jpeg;base64,QUJD');
  assert.equal(image.dataset.imageEmbedFailed, undefined);
});

test('normalization preserves an embedded image over its old lazy-loading URL', () => {
  const code = extractBetween('        function normalizeMediaSources(root, baseUrl = \'\') {', '        function addCoverImage');
  const attrs = { src: 'data:image/jpeg;base64,QUJD', 'data-src': 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.jpg' };
  const img = {
    tagName: 'IMG', style: { setProperty() {}, removeProperty() {} },
    getAttribute: name => attrs[name] || null,
    setAttribute: (name, value) => { attrs[name] = value; },
    removeAttribute: name => { delete attrs[name]; },
    closest: () => null,
  };
  const app = vm.createContext({
    stripFixedLayout() {}, firstUsableMediaValue: (el, names) => names.map(n => el.getAttribute(n)).find(Boolean) || '',
    isPlaceholderImageUrl: value => /data:image\/gif/i.test(value || ''),
    largestFromSrcset: () => '', resolveMediaUrl: value => value, toOriginalImageUrl: value => value,
  });
  vm.runInContext(`${code}\nglobalThis.normalize = normalizeMediaSources;`, app);
  app.normalize({ querySelectorAll: () => [img] });
  assert.equal(attrs.src, 'data:image/jpeg;base64,QUJD');
});

test('linked-image recovery preserves a real embedded GIF', () => {
  const code = extractBetween('        function promoteLinkedImageTargets(root, baseUrl = \'\') {', '        function resolveMediaUrl');
  const attrs = { src: 'data:image/gif;base64,R0lGODlh' };
  const img = { getAttribute: name => attrs[name] || null, setAttribute: (name, value) => { attrs[name] = value; }, removeAttribute: name => { delete attrs[name]; } };
  const anchor = { getAttribute: () => 'https://imgs.gotrip.hk/wp-content/uploads/2026/12/story.gif', querySelectorAll: () => [img] };
  const app = vm.createContext({ isLikelyImageUrl: () => true, resolveMediaUrl: value => value, isPlaceholderImageUrl: value => /data:image\/gif/i.test(value || '') });
  vm.runInContext(`${code}\nglobalThis.promote = promoteLinkedImageTargets;`, app);
  app.promote({ querySelectorAll: () => [anchor] });
  assert.equal(attrs.src, 'data:image/gif;base64,R0lGODlh');
});

test('opening finish tools prepares the current article after saved edits or cleanup', () => {
  const code = extractBetween('        function toggleFinishTools(forceOpen) {', '        function clearUrlHistory() {');
  let preparations = 0;
  const panel = { classList: { toggle() {} } };
  const app = vm.createContext({
    document: { getElementById: id => id === 'finishToolsPanel' ? panel : null, querySelectorAll: () => [], querySelector: () => null },
    finishToolsOpen: false,
    contentArea: {},
    prepareArticleImagesForSharing: () => { preparations++; },
    updateCleanupPanels() {}, bringPanelIntoView() {},
  });
  vm.runInContext(`${code}\nglobalThis.openFinish = toggleFinishTools;`, app);
  app.openFinish(true);
  assert.equal(preparations, 1);
});

test('all share buttons stay disabled until background image preparation completes', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  let finishPreparation;
  const pendingPreparation = new Promise(resolve => { finishPreparation = resolve; });
  const labels = ['分享預覽圖', '分享 HTML 檔', '試驗：同時分享圖＋HTML'].map(textContent => ({ textContent }));
  const buttons = labels.map(label => ({ dataset: {}, disabled: false, querySelector: () => label }));
  const buttonIds = { shareBtn: buttons[0], shareHtmlBtn: buttons[1], shareBothBtn: buttons[2] };
  const app = vm.createContext({
    URL,
    location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' },
    document: { getElementById: id => buttonIds[id] || null },
    console: { error() {} },
  });
  vm.runInContext(`${preparation}\nglobalThis.prepare = prepareArticleImagesForSharing;`, app);
  app.preloadImagesForOffline = () => pendingPreparation;

  const pending = app.prepare({});
  assert.ok(buttons.every(button => button.disabled));
  assert.ok(labels.every(label => /準備圖片/.test(label.textContent)));
  finishPreparation();
  await pending;
  assert.ok(buttons.every(button => !button.disabled));
  assert.deepEqual(labels.map(label => label.textContent), ['分享預覽圖', '分享 HTML 檔', '試驗：同時分享圖＋HTML']);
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
    sharePreviewFile: null,
    sharePreviewMeta: null,
    buildExportHTML: () => '<img src="data:image/jpeg;base64,QUJD">',
    currentArticleUrl: 'https://example.com/article',
    exportFileName: () => 'article.html',
    showShareToast: (message, isError) => toasts.push({ message, isError }),
  });
  const shareCode = extractBetween(
    "        async function shareArticle(fileKind = 'html') {",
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


test('share preview generator uses the first embedded raster image and renders the article title', async () => {
  const helpers = extractBetween(
    '        function getSharePreviewDetails(root) {',
    '        function prepareArticleImagesForSharing(root) {'
  );
  const drawnImages = [];
  const renderedText = [];
  const canvasContext = {
    fillRect() {},
    drawImage(image) { drawnImages.push(image); },
    measureText(text) { return { width: String(text).length * 20 }; },
    fillText(text) { renderedText.push(text); },
  };
  const canvas = {
    getContext: () => canvasContext,
    toBlob(callback, type) { callback(new Blob(['preview-bytes'], { type })); },
  };
  const cover = {
    naturalWidth: 1200,
    naturalHeight: 800,
    getAttribute: name => name === 'src' ? 'data:image/jpeg;base64,QUJD' : null,
  };
  const root = {
    querySelector: selector => selector === 'h1' ? { textContent: '示範文章標題' } : null,
    querySelectorAll: selector => selector === 'img[src]' ? [cover] : [],
  };
  const app = vm.createContext({
    File,
    Blob,
    document: { createElement: name => name === 'canvas' ? canvas : null },
    articleTitle: '另一個標題',
  });
  vm.runInContext(`${helpers}\nglobalThis.makePreview = buildSharePreviewFile;`, app);

  const preview = await app.makePreview(root);

  assert.equal(preview.file.type, 'image/jpeg');
  assert.match(preview.file.name, /\.jpg$/);
  assert.equal(preview.details.title, '示範文章標題');
  assert.equal(drawnImages[0], cover);
  assert.ok(renderedText.some(text => text.includes('示範文章標題')));
});

function makePreviewShareApp({ canShare = files => files.length <= 2, previewReady = true, previewMatches = true } = {}) {
  const sharedCalls = [];
  const toasts = [];
  let downloadCount = 0;
  const previewFile = new File(['preview'], '示範文章-預覽.jpg', { type: 'image/jpeg' });
  let preparations = 0;
  const context = vm.createContext({
    File,
    console: { error() {} },
    document: { getElementById: () => ({ disabled: false, querySelector: () => ({ textContent: '分享檔案' }) }) },
    contentArea: { querySelectorAll: () => [], querySelector: () => null },
    navigator: {
      canShare: ({ files }) => canShare(files),
      share: payload => { sharedCalls.push(payload); return Promise.resolve(); },
    },
    articleImagesPreparing: false,
    articleTitle: '示範文章',
    sharePreviewFile: previewReady ? previewFile : null,
    sharePreviewMeta: previewReady ? { title: '示範文章', imageSrc: '' } : null,
    isSharePreviewCurrent: () => previewMatches,
    prepareArticleImagesForSharing: () => { preparations++; },
    buildExportHTML: () => '<h1>示範文章</h1>',
    currentArticleUrl: 'https://example.com/article',
    location: { href: 'https://example.com/article' },
    exportFileName: () => '示範文章.html',
    showShareToast: (message, isError) => toasts.push({ message, isError }),
    downloadShareFile: () => { downloadCount++; },
    downloadHTML: () => { downloadCount++; return Promise.resolve(); },
  });
  const shareCode = extractBetween(
    "        async function shareArticle(fileKind = 'html') {",
    '        // 輕量提示條'
  );
  vm.runInContext(`${shareCode}\nglobalThis.runShareArticle = shareArticle;`, context);
  return { context, sharedCalls, toasts, previewFile, get preparations() { return preparations; }, get downloadCount() { return downloadCount; } };
}

test('share sends only the JPEG preview when the user chooses the preview action', async () => {
  const app = makePreviewShareApp();
  const pending = app.context.runShareArticle('preview');
  assert.equal(app.sharedCalls.length, 1, 'navigator.share is called before the first await');
  assert.deepEqual(Array.from(app.sharedCalls[0].files, file => file.name), ['示範文章-預覽.jpg']);
  assert.equal(app.sharedCalls[0].files[0].type, 'image/jpeg');
  assert.equal(app.sharedCalls[0].text, undefined);
  assert.equal(app.sharedCalls[0].title, undefined);
  await pending;
});

test('share sends only the HTML file when the user chooses the HTML action', async () => {
  const app = makePreviewShareApp();
  const pending = app.context.runShareArticle('html');
  assert.equal(app.sharedCalls.length, 1);
  assert.deepEqual(Array.from(app.sharedCalls[0].files, file => file.name), ['示範文章.html']);
  assert.equal(app.sharedCalls[0].text, '示範文章');
  await pending;
});

test('experimental action shares the preview image and HTML together without caption text', async () => {
  const app = makePreviewShareApp();
  const pending = app.context.runShareArticle('both');
  assert.equal(app.sharedCalls.length, 1);
  assert.deepEqual(Array.from(app.sharedCalls[0].files, file => file.name), ['示範文章-預覽.jpg', '示範文章.html']);
  assert.equal(app.sharedCalls[0].files[0].type, 'image/jpeg');
  assert.equal(app.sharedCalls[0].files[1].type, 'text/html');
  assert.equal(app.sharedCalls[0].title, undefined);
  assert.equal(app.sharedCalls[0].text, undefined);
  await pending;
});

test('when a file cannot be shared, it is downloaded instead of silently sending text only', async () => {
  const app = makePreviewShareApp({ canShare: () => false });
  await app.context.runShareArticle('html');
  assert.equal(app.sharedCalls.length, 0);
  assert.equal(app.downloadCount, 1);
  assert.match(app.toasts[0].message, /儲存|下載/);
});

test('a stale preview is regenerated in the background instead of being shared with changed article content', async () => {
  const app = makePreviewShareApp({ previewMatches: false });
  await app.context.runShareArticle();
  assert.equal(app.sharedCalls.length, 0);
  assert.equal(app.preparations, 1);
  assert.match(app.toasts[0].message, /預覽/);
});


test('share button stays disabled until background preview rendering finishes', async () => {
  const preparation = extractBetween(
    '        const IMAGE_PROXY_BASE_URL =',
    '        async function buildExportHTMLWithImages() {'
  );
  let finishPreview;
  const previewPending = new Promise(resolve => { finishPreview = resolve; });
  const previewLabel = { textContent: '分享預覽圖' };
  const htmlLabel = { textContent: '分享 HTML 檔' };
  const bothLabel = { textContent: '試驗：同時分享圖＋HTML' };
  const previewButton = { dataset: {}, disabled: false, querySelector: () => previewLabel };
  const htmlButton = { dataset: {}, disabled: false, querySelector: () => htmlLabel };
  const bothButton = { dataset: {}, disabled: false, querySelector: () => bothLabel };
  const buttons = { shareBtn: previewButton, shareHtmlBtn: htmlButton, shareBothBtn: bothButton };
  const app = vm.createContext({
    URL,
    location: { href: 'https://cw91020251212.github.io/Pure-reader-hk/' },
    document: { getElementById: id => buttons[id] || null },
    console: { error() {} },
  });
  vm.runInContext(`${preparation}\nglobalThis.prepare = prepareArticleImagesForSharing;`, app);
  app.preloadImagesForOffline = async () => {};
  app.buildSharePreviewFile = () => previewPending;

  const pending = app.prepare({ querySelectorAll: () => [], querySelector: () => null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(previewButton.disabled, true);
  assert.equal(htmlButton.disabled, true);
  assert.equal(bothButton.disabled, true);
  assert.match(previewLabel.textContent, /準備圖片/);
  assert.match(htmlLabel.textContent, /準備圖片/);
  assert.match(bothLabel.textContent, /準備圖片/);
  finishPreview({ file: new File(['preview'], '文章-預覽.jpg', { type: 'image/jpeg' }), details: { title: '文章', imageSrc: '' } });
  await pending;
  assert.equal(previewButton.disabled, false);
  assert.equal(htmlButton.disabled, false);
  assert.equal(bothButton.disabled, false);
  assert.equal(previewLabel.textContent, '分享預覽圖');
  assert.equal(htmlLabel.textContent, '分享 HTML 檔');
  assert.equal(bothLabel.textContent, '試驗：同時分享圖＋HTML');
});

test('when the preview is not ready, the preview action does not send a text-only message', async () => {
  const app = makePreviewShareApp({ previewReady: false });
  await app.context.runShareArticle('preview');
  assert.equal(app.sharedCalls.length, 0);
  assert.match(app.toasts[0].message, /預覽/);
});

test('unsupported preview sharing downloads the preview instead of sending the source URL', async () => {
  const app = makePreviewShareApp({ canShare: () => false });
  await app.context.runShareArticle('preview');
  assert.equal(app.sharedCalls.length, 0);
  assert.equal(app.downloadCount, 1);
  assert.match(app.toasts[0].message, /儲存|下載/);
});

test('unsupported experimental sharing downloads both files and directs to separate actions', async () => {
  const app = makePreviewShareApp({ canShare: () => false });
  await app.context.runShareArticle('both');
  assert.equal(app.sharedCalls.length, 0);
  assert.equal(app.downloadCount, 2);
  assert.match(app.toasts[0].message, /分開/);
});
