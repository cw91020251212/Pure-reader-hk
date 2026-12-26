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

function createApp(readLocalFile) {
  const classList = { add() {}, remove() {} };
  const context = vm.createContext({
    document: { getElementById: () => ({ classList }) },
    resetUI() {},
    setDocumentPickerState() {},
    readLocalFile,
    renderContent() {},
    togglePastePanel() {},
    showError() {},
    console: { error() {} },
  });

  vm.runInContext(`
    let currentArticleUrl = 'https://example.com/old-article';
    let currentEditRecord = { url: currentArticleUrl, currentHTML: '<p>old article</p>' };
    let lastLocalFileImportMessage = '';
    ${extractBetween('        function setCurrentArticleUrl(url) {', '        function findRecordElement(')}
    ${extractBetween('        async function processLocalFile(file, sourceLabel = \'檔案\') {', '        function handleSharedFile(')}
    globalThis.getSourceState = () => ({ currentArticleUrl, currentEditRecord });
  `, context);

  return context;
}

test('local file import clears the previous URL and edit-record binding', async () => {
  const app = createApp(async () => '<h1>本機文件</h1>');

  await vm.runInContext("processLocalFile({ name: 'local.txt' })", app);

  const state = app.getSourceState();
  assert.equal(state.currentArticleUrl, '');
  assert.equal(state.currentEditRecord, null);
});

test('a failed local file import also clears the previous URL binding', async () => {
  const app = createApp(async () => { throw new Error('解析失敗'); });

  await vm.runInContext("processLocalFile({ name: 'broken.txt' })", app);

  const state = app.getSourceState();
  assert.equal(state.currentArticleUrl, '');
  assert.equal(state.currentEditRecord, null);
});
