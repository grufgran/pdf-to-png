import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { serve } from './dev-server.mjs';
import { pdfFile } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium, firefox } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const JSZip = require('../lib/jszip/dist/jszip.min.js');
const channel = process.env.BROWSER_CHANNEL || 'chrome';
const isFirefox = channel === 'firefox';
let server;
let url;
let browser;

before(async () => {
  ({ server, url } = await serve(0, '/pdf-to-png/'));
  browser = await (isFirefox ? firefox.launch() : chromium.launch({ channel }));
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function openApp(t, options) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  t.after(() => context.close());
  const requests = [];
  const errors = [];
  const failed = [];
  context.on('request', (request) => requests.push(request));
  context.on('requestfailed', (request) => failed.push(request.url()));
  context.on('response', (response) => {
    if (response.status() >= 400) failed.push(response.url());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/Content.Security.Policy|Refused to /i.test(message.text())) errors.push(message.text());
  });
  t.after(() => {
    assert.deepEqual(errors, []);
    for (const request of requests) {
      if (request.url().startsWith('blob:')) continue;
      assert.ok(request.url().startsWith(url), request.url());
      assert.equal(request.method(), 'GET');
      assert.equal(new URL(request.url()).search, '');
      assert.equal(request.postData(), null);
    }
    assert.deepEqual(failed, []);
  });
  await page.goto(url);
  return page;
}

async function chooseFiles(page, files, button = '#add-files') {
  const chooser = page.waitForEvent('filechooser');
  await page.locator(button).click();
  await (await chooser).setFiles(files);
}

async function dropFiles(page, files) {
  const transfer = await page.evaluateHandle((entries) => {
    const data = new DataTransfer();
    for (const { name, mimeType, buffer } of entries) {
      data.items.add(new File([new Uint8Array(buffer)], name, { type: mimeType }));
    }
    return data;
  }, files.map((file) => ({ ...file, buffer: [...file.buffer] })));
  await page.locator('#drop-zone').dispatchEvent('dragover', { dataTransfer: transfer });
  assert.match(await page.locator('#drop-zone').getAttribute('class'), /is-dragging/);
  await page.locator('#drop-zone').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
}

async function getDownload(page, locator, filename) {
  const pending = page.waitForEvent('download');
  await locator.click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), filename);
  return readFile(await download.path());
}

async function expectStatus(card, text) {
  await card.locator('.document-status').getByText(text, { exact: true }).waitFor();
}

test('default DPI, Swedish filename, PNG pixels, preview, clipboard and single ZIP', async (t) => {
  const page = await openApp(t);
  assert.equal(await page.locator('#dpi').inputValue(), '200');
  assert.equal(await page.locator('#download-zip').isDisabled(), true);
  await chooseFiles(page, pdfFile('Årsöversikt ä.pdf', undefined, { scan: true }), '#drop-zone');
  await expectStatus(page.locator('.document'), 'Complete');
  assert.match(await page.locator('.document-meta').innerText(), /1 page\s+200 DPI/);
  assert.match(await page.locator('.page-meta').innerText(), /Page 1 · 400 × 600 px · [\d.]+ (B|KiB)/);

  const filename = 'Årsöversikt ä.png';
  const png = await getDownload(page, page.locator('.download'), filename);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 400);
  assert.equal(png.readUInt32BE(20), 600);
  const colors = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const at = (x, y) => [...context.getImageData(x, y, 1, 1).data];
    return [at(0, 0), at(65, 380), at(205, 380)];
  }, [...png]);
  assert.deepEqual(colors, [[255, 255, 255, 255], [255, 0, 0, 255], [0, 0, 255, 255]]);

  const thumbnail = page.getByRole('button', { name: `Preview ${filename}` });
  await thumbnail.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: filename }).waitFor();
  await page.waitForFunction(() => document.querySelector('#preview-image').naturalWidth === 400);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await thumbnail.evaluate((node) => node === document.activeElement), true);

  if (!isFirefox) await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = page.getByRole('button', { name: `Copy ${filename} to clipboard` });
  if (!isFirefox || await copy.count()) {
    await copy.click();
    await page.getByText(`Copied ${filename} to the clipboard.`).waitFor();
    if (!isFirefox) {
      const types = await page.evaluate(async () => (await navigator.clipboard.read())[0].types);
      assert.deepEqual(types, ['image/png']);
    }
    await page.evaluate(() => {
      navigator.clipboard.write = () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
    });
    await copy.click();
    await page.getByText('Clipboard access failed.', { exact: false }).waitFor();
  }

  const archive = await getDownload(page, page.locator('#download-zip'), 'Årsöversikt ä.zip');
  const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files), [filename]);
  assert.deepEqual(await zip.file(filename).async('nodebuffer'), png);
});

test('multi-file selection, drops, all DPI settings, rotation and ZIP collisions', async (t) => {
  const page = await openApp(t);
  const cards = page.locator('.document');
  await page.locator('#dpi').selectOption('100');
  await chooseFiles(page, [pdfFile('invoice.pdf', [[144, 216], [144, 216, 90]]), pdfFile('invoice_page-1.pdf')]);
  await page.locator('#dpi').selectOption('150');
  await dropFiles(page, [pdfFile('invoice.pdf', [[144, 216], [216, 144]])]);
  await page.locator('#dpi').selectOption('300');
  await chooseFiles(page, pdfFile('landscape.pdf', [[216, 144]]));

  for (let i = 0; i < 4; i += 1) await expectStatus(cards.nth(i), 'Complete');
  assert.equal(await cards.count(), 4);
  assert.match(await cards.nth(0).locator('.document-meta').innerText(), /2 pages\s+100 DPI/);
  assert.match(await cards.nth(0).locator('.page-meta').nth(0).innerText(), /200 × 300 px/);
  assert.match(await cards.nth(0).locator('.page-meta').nth(1).innerText(), /300 × 200 px/);
  assert.match(await cards.nth(2).locator('.page-meta').nth(0).innerText(), /300 × 450 px/);
  assert.match(await cards.nth(3).locator('.page-meta').innerText(), /900 × 600 px/);
  assert.equal(await cards.nth(0).locator('progress').evaluate((node) => node.position), 1);

  const expected = [
    'invoice_page-1.png', 'invoice_page-2.png', 'invoice_page-1 (2).png',
    'invoice_page-1 (3).png', 'invoice_page-2 (2).png', 'landscape.png',
  ];
  assert.deepEqual(await page.locator('.page-name').allTextContents(), expected);
  const archive = await getDownload(page, page.locator('#download-zip'), 'pdf-to-png.zip');
  const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files), expected);
});

test('invalid, corrupted, encrypted and unsupported files and oversized pages are isolated', async (t) => {
  const page = await openApp(t);
  await dropFiles(page, [
    { name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid') },
    { name: 'corrupted.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\ncorrupted') },
    pdfFile('locked.pdf', undefined, { encrypted: true }),
    { name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic text') },
    pdfFile('partial.pdf', [[10000, 10000], [144, 216]]),
  ]);
  const cards = page.locator('.document');
  await expectStatus(cards.nth(4), '1 of 2 converted');
  const errors = await page.locator('.document-error').allTextContents();
  assert.deepEqual(errors, [
    'This file is invalid or damaged.', 'This file is invalid or damaged.',
    'Password-protected PDFs are unsupported.', 'Select a PDF document.',
    'Page 1: This page exceeds the canvas size limit. Try a lower DPI.',
  ]);
  const archive = await getDownload(page, page.locator('#download-zip'), 'partial.zip');
  assert.deepEqual(Object.keys((await JSZip.loadAsync(archive)).files), ['partial_page-2.png']);
  await page.locator('#clear-all').click();
  assert.equal(await cards.count(), 0);
  assert.equal(await page.locator('#clear-all').isDisabled(), true);
  assert.equal(await page.locator('#download-zip').isDisabled(), true);
  await page.locator('#empty').waitFor();
});

test('clear during conversion, then add a new PDF at mobile width in dark mode', async (t) => {
  const page = await openApp(t, { viewport: { width: 320, height: 740 }, colorScheme: 'dark' });
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name === 'slow.pdf') return new Promise((resolve) => { window.finishReading = resolve; });
      return read.call(this);
    };
  });
  await chooseFiles(page, pdfFile('slow.pdf'));
  await expectStatus(page.locator('.document'), 'Opening PDF…');
  assert.equal(await page.locator('#download-zip').isDisabled(), true);
  await page.locator('#clear-all').click();
  await chooseFiles(page, pdfFile(`${'Långt'.repeat(24)}.pdf`));
  await expectStatus(page.locator('.document'), 'Queued');
  await page.evaluate(() => window.finishReading(new ArrayBuffer(0)));
  await expectStatus(page.locator('.document'), 'Complete');
  assert.equal(await page.locator('.document').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('body').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(23, 22, 35)');
  if (process.env.APP_SCREENSHOT) await page.screenshot({ path: process.env.APP_SCREENSHOT, fullPage: true });
});
