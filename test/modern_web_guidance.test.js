import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const styleCss = fs.readFileSync(path.join(rootDir, 'src', 'style.css'), 'utf-8');
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const mainJs = fs.readFileSync(path.join(rootDir, 'src', 'main.js'), 'utf-8');
const iconsJs = fs.readFileSync(path.join(rootDir, 'src', 'icons.js'), 'utf-8');

test('src/style.css follows modern scrollbar, color-scheme, dialog, tabs, and content-visibility guidance', () => {
  assert.match(styleCss, /color-scheme:\s*light/);
  assert.match(styleCss, /color-scheme:\s*dark/);
  assert.match(styleCss, /accent-color:/);

  assert.match(styleCss, /scrollbar-color:/);
  assert.match(styleCss, /scrollbar-width:\s*thin/);
  assert.match(styleCss, /@supports not \(scrollbar-color:\s*auto\)/);

  assert.match(styleCss, /\.filter-pill\[aria-selected="true"\]/);
  assert.match(styleCss, /dialog:modal/);
  assert.match(styleCss, /dialog::backdrop\s*\{[\s\S]*?overflow:\s*hidden/);
  assert.match(styleCss, /content-visibility:\s*auto/);
  assert.match(styleCss, /contain-intrinsic-size:/);
});

test('index.html uses color-scheme meta, inline FOUC theme script, search landmark, accessible terminal and progressbar', () => {
  const headMatch = indexHtml.match(/<head>([\s\S]*?)<\/head>/);
  assert.ok(headMatch, '<head> section should exist');
  const headContent = headMatch[1];

  assert.match(headContent, /<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/);
  assert.match(headContent, /<script>[\s\S]*?localStorage\.getItem\('theme'\)[\s\S]*?meta\[name="color-scheme"\][\s\S]*?<\/script>/);

  assert.match(indexHtml, /<search\s+class="[^"]*"\s+aria-label="/);
  assert.match(indexHtml, /<input[\s\S]*?id="searchInput"[\s\S]*?aria-label="/);
  assert.match(indexHtml, /<progress\s+id="batchProgressBar"[^>]*max="100"[^>]*value="0"/);
  assert.match(indexHtml, /id="terminalContent"[\s\S]*?tabindex="0"[\s\S]*?role="region"/);
  assert.match(indexHtml, /id="toast"[\s\S]*?role="status"[\s\S]*?aria-live="polite"/);
});

test('index.html converts all 9 modals to native <dialog> with closedby="any" and autofocus on safe dismiss controls', () => {
  const modalIds = [
    'batchConfirmModal',
    'forceStopConfirmModal',
    'checkProfileConfirmModal',
    'fastAotConfirmModal',
    'fastAotResultModal',
    'queueStatusModal',
    'devicePropsModal',
    'splitModal',
    'rootExpertModal',
  ];

  for (const id of modalIds) {
    const dialogRegex = new RegExp(`<dialog\\s+id="${id}"[^>]*closedby="any"`);
    assert.match(indexHtml, dialogRegex, `${id} should be a native <dialog> with closedby="any"`);
  }

  assert.doesNotMatch(indexHtml, /role="dialog"/);
  assert.doesNotMatch(indexHtml, /aria-modal="true"/);

  const safeButtonIds = [
    'btnCancelBatchModal',
    'btnCancelForceStopModal',
    'btnCancelCheckProfileModal',
    'btnCancelFastAotModal',
    'btnCloseFastAotResultModal',
    'btnCloseQueueModalHeader',
    'btnCloseDevicePropsModalHeader',
    'btnCloseSplitModalHeader',
    'btnCloseRootModalHeader',
  ];

  for (const btnId of safeButtonIds) {
    const btnRegex = new RegExp(`<button\\s+id="${btnId}"[^>]*autofocus`);
    assert.match(indexHtml, btnRegex, `${btnId} should have autofocus`);
  }
});

test('src/main.js and src/icons.js implement native dialog control, system theme sync, focus-paused toasts, and ARIA progress updates', () => {
  assert.match(mainJs, /function openModalDialog\(/);
  assert.match(mainJs, /function closeModalDialog\(/);
  assert.match(mainJs, /'closedBy' in HTMLDialogElement\.prototype/);
  assert.match(mainJs, /showModal\(\)/);
  assert.match(mainJs, /addEventListener\('close'/);

  assert.match(mainJs, /applyTheme\(state\.theme,\s*\{\s*persist:\s*false\s*\}\)/);
  assert.match(mainJs, /themeMediaQuery\?\.addEventListener\('change'/);
  assert.match(mainJs, /window\.addEventListener\('storage'/);

  assert.match(mainJs, /el\.toast\.setAttribute\('role',\s*isError \? 'alert' : 'status'\)/);
  assert.match(mainJs, /el\.toast\.setAttribute\('aria-live',\s*isError \? 'assertive' : 'polite'\)/);
  assert.match(mainJs, /el\.toast\?\.addEventListener\('focusin'/);
  assert.match(mainJs, /el\.toast\?\.addEventListener\('focusout'/);

  assert.match(mainJs, /function setBatchProgressValue\(/);
  assert.match(iconsJs, /aria-hidden="true"/);
});
