import { getDocument, GlobalWorkerOptions } from './lib/pdfjs/build/pdf.min.mjs';

const asset = (path) => new URL(`./lib/pdfjs/${path}`, import.meta.url).href;
GlobalWorkerOptions.workerSrc = asset('build/pdf.worker.min.mjs');
GlobalWorkerOptions.rendererSrc = asset('build/pdf.renderer.min.mjs');

const fileInput = document.querySelector('#file-input');
const dropZone = document.querySelector('#drop-zone');
const dpiSelect = document.querySelector('#dpi');
const addButton = document.querySelector('#add-files');
const clearButton = document.querySelector('#clear-all');
const zipButton = document.querySelector('#download-zip');
const documents = document.querySelector('#documents');
const empty = document.querySelector('#empty');
const feedback = document.querySelector('#feedback');
const preview = document.querySelector('#preview');
const previewTitle = document.querySelector('#preview-title');
const previewImage = document.querySelector('#preview-image');

const results = [];
const queue = [];
const outputNames = new Set();
const canCopy = window.isSecureContext && !!navigator.clipboard?.write &&
  typeof ClipboardItem === 'function' && (ClipboardItem.supports?.('image/png') ?? true);
let activeJob;
let makingZip = false;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value) node.textContent = value;
  return node;
}

function report(message, isError = false) {
  feedback.classList.toggle('is-error', isError);
  feedback.textContent = message;
}

function updateToolbar() {
  empty.hidden = results.length > 0;
  clearButton.disabled = results.length === 0 || makingZip;
  zipButton.disabled = !!activeJob || queue.length > 0 || makingZip ||
    !results.some((result) => result.images.length > 0);
  zipButton.textContent = makingZip ? 'Creating ZIP…' : 'Download all as ZIP';
}

function addFiles(files) {
  if (!files.length) return;
  report('');
  const dpi = Number(dpiSelect.value);
  for (const file of files) {
    const card = element('article', 'document');
    const status = element('span', 'document-status', 'Queued');
    status.setAttribute('role', 'status');
    const pageCount = element('span', '', 'Pages pending');
    const meta = element('div', 'document-meta');
    meta.append(pageCount, element('span', '', `${dpi} DPI`), status);
    const progress = element('progress');
    progress.setAttribute('aria-label', `Conversion progress for ${file.name}`);
    progress.value = 0;
    const errors = element('p', 'document-error');
    errors.hidden = true;
    const pages = element('ol', 'pages');
    pages.hidden = true;
    card.append(element('h3', '', file.name), meta, progress, errors, pages);
    documents.append(card);

    const stem = (file.name.replace(/\.pdf$/i, '') || 'document').replace(/[\\/]/g, '_');
    const result = { stem, dpi, status, pageCount, progress, errors, pages, images: [] };
    results.push(result);
    queue.push({ file, result });
  }
  updateToolbar();
  void processQueue();
}

async function processQueue() {
  if (activeJob) return;
  while (queue.length > 0) {
    activeJob = queue.shift();
    await convert(activeJob);
    activeJob = undefined;
  }
  updateToolbar();
}

function showError(result, message) {
  result.errors.hidden = false;
  result.errors.textContent = message;
}

async function convert(job) {
  const { file, result } = job;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    result.status.textContent = 'Unsupported file';
    showError(result, 'Select a PDF document.');
    return;
  }

  result.status.textContent = 'Opening PDF…';
  result.progress.removeAttribute('value');
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (job.cancelled) return;

    job.loading = getDocument({
      data,
      cMapUrl: asset('cmaps/'),
      standardFontDataUrl: asset('standard_fonts/'),
      iccUrl: asset('iccs/'),
      wasmUrl: asset('wasm/'),
      stopAtErrors: true,
      enableXfa: false,
    });
    const pdf = await job.loading.promise;
    if (job.cancelled) return;

    const total = pdf.numPages;
    result.pageCount.textContent = `${total} ${total === 1 ? 'page' : 'pages'}`;
    result.progress.max = total;
    result.progress.value = 0;
    let failed = 0;
    let firstError;
    for (let number = 1; number <= total && !job.cancelled; number += 1) {
      result.status.textContent = `Converting page ${number} of ${total}…`;
      try {
        const image = await renderPage(job, pdf, number);
        if (job.cancelled) break;
        addImage(result, image, total);
      } catch (error) {
        if (job.cancelled) break;
        failed += 1;
        firstError ??= `Page ${number}: ${error instanceof CanvasLimitError ? error.message : 'The page could not be rendered.'}`;
      }
      result.progress.value = number;
    }
    if (job.cancelled) return;

    if (failed) {
      result.status.textContent = `${result.images.length} of ${total} converted`;
      showError(result, failed === 1 ? firstError : `${failed} pages failed. ${firstError}`);
    } else {
      result.status.textContent = 'Complete';
    }
  } catch (error) {
    if (job.cancelled) return;
    result.status.textContent = 'Conversion failed';
    if (error.name === 'PasswordException') {
      showError(result, 'Password-protected PDFs are unsupported.');
    } else if (error.name === 'InvalidPDFException') {
      showError(result, 'This file is invalid or damaged.');
    } else if (error instanceof RangeError) {
      showError(result, 'There was not enough memory to open this PDF.');
    } else {
      showError(result, 'This PDF could not be opened. Check the file and try again.');
    }
    result.progress.value = 0;
  } finally {
    await releasePdf(job);
  }
}

async function releasePdf(job) {
  if (!job.loading) return;
  job.releasing ??= job.loading.destroy().catch(() => {});
  await job.releasing;
}

class CanvasLimitError extends Error {}

function pngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new CanvasLimitError('The browser could not create the PNG. Try a lower DPI.'));
    }, 'image/png');
  });
}

async function thumbnailBlob(source) {
  const thumbnail = document.createElement('canvas');
  const scale = Math.min(1, 144 / Math.max(source.width, source.height));
  thumbnail.width = Math.max(1, Math.round(source.width * scale));
  thumbnail.height = Math.max(1, Math.round(source.height * scale));
  try {
    const context = thumbnail.getContext('2d');
    context.drawImage(source, 0, 0, thumbnail.width, thumbnail.height);
    return await pngBlob(thumbnail);
  } finally {
    thumbnail.width = thumbnail.height = 0;
  }
}

async function renderPage(job, pdf, number) {
  const page = await pdf.getPage(number);
  if (job.cancelled) return;
  const canvas = document.createElement('canvas');
  try {
    const viewport = page.getViewport({ scale: job.result.dpi / 72 });
    // Avoid an extra pixel when a mathematically integral edge rounds slightly up.
    const width = Math.max(1, Math.ceil(viewport.width - 1e-8));
    const height = Math.max(1, Math.ceil(viewport.height - 1e-8));
    // Bound each canvas to about 122 MiB of raw pixels before PDF.js working memory.
    if (!(viewport.width > 0 && viewport.height > 0) || Math.max(width, height) > 16384 || width * height > 32_000_000) {
      throw new CanvasLimitError('This page exceeds the canvas size limit. Try a lower DPI.');
    }
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new CanvasLimitError('There was not enough memory to render this page.');
    job.rendering = page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' });
    await job.rendering.promise;
    job.rendering = undefined;
    if (job.cancelled) return;
    const blob = await pngBlob(canvas);
    const thumbnail = job.cancelled ? null : await thumbnailBlob(canvas).catch(() => null);
    return { number, width, height, blob, thumbnail };
  } finally {
    job.rendering = undefined;
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

function uniqueName(base) {
  let name = `${base}.png`;
  let suffix = 2;
  const key = () => name.normalize('NFC').toLowerCase();
  while (outputNames.has(key())) {
    name = `${base} (${suffix}).png`;
    suffix += 1;
  }
  outputNames.add(key());
  return name;
}

function formatSize(bytes) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function addImage(result, { number, width, height, blob, thumbnail }, total) {
  const base = total === 1 ? result.stem : `${result.stem}_page-${number}`;
  const name = uniqueName(base);
  const url = URL.createObjectURL(blob);
  const thumbnailUrl = thumbnail ? URL.createObjectURL(thumbnail) : url;
  result.images.push({ name, blob, url, thumbnailUrl });

  const row = element('li', 'page');
  const previewButton = element('button', 'thumbnail');
  previewButton.type = 'button';
  previewButton.setAttribute('aria-label', `Preview ${name}`);
  const image = element('img');
  image.src = thumbnailUrl;
  image.alt = '';
  image.loading = 'lazy';
  previewButton.append(image);
  previewButton.addEventListener('click', () => {
    previewTitle.textContent = name;
    previewImage.alt = `Page ${number} preview`;
    previewImage.src = url;
    preview.showModal();
  });

  const details = element('div');
  details.append(element('p', 'page-name', name),
    element('p', 'page-meta', `Page ${number} · ${width} × ${height} px · ${formatSize(blob.size)}`));

  const actions = element('div', 'page-actions');
  const download = element('a', 'download', 'Download PNG');
  download.href = url;
  download.download = name;
  download.setAttribute('aria-label', `Download ${name}`);
  actions.append(download);
  if (canCopy) {
    const copy = element('button', '', 'Copy image');
    copy.type = 'button';
    copy.setAttribute('aria-label', `Copy ${name} to clipboard`);
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        report(`Copied ${name} to the clipboard.`);
      } catch {
        report('Clipboard access failed. You can download the PNG instead.', true);
      }
    });
    actions.append(copy);
  }
  row.append(previewButton, details, actions);
  result.pages.hidden = false;
  result.pages.append(row);
}

async function downloadZip() {
  const converted = results.filter((result) => result.images.length > 0);
  if (!converted.length || makingZip) return;
  makingZip = true;
  updateToolbar();
  report('Creating ZIP…');
  try {
    const zip = new window.JSZip();
    for (const result of converted) {
      for (const { name, blob } of result.images) zip.file(name, blob);
    }
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    const name = converted.length === 1 ? `${converted[0].stem}.zip` : 'pdf-to-png.zip';
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    report(`Download started for ${name}.`);
  } catch {
    report('The ZIP could not be created. Try downloading the PNG images individually.', true);
  } finally {
    makingZip = false;
    updateToolbar();
  }
}

function clearAll() {
  queue.length = 0;
  if (activeJob) {
    activeJob.cancelled = true;
    activeJob.rendering?.cancel();
    void releasePdf(activeJob);
  }
  if (preview.open) preview.close();
  previewImage.removeAttribute('src');
  documents.replaceChildren();
  for (const result of results) {
    for (const { url, thumbnailUrl } of result.images) {
      URL.revokeObjectURL(url);
      if (thumbnailUrl !== url) URL.revokeObjectURL(thumbnailUrl);
    }
  }
  results.length = 0;
  outputNames.clear();
  updateToolbar();
  addButton.focus();
  report('Cleared all documents and images.');
}

for (const button of [dropZone, addButton]) {
  button.addEventListener('click', () => fileInput.click());
}
fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});

window.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  const overDropZone = dropZone.contains(event.target);
  event.dataTransfer.dropEffect = overDropZone ? 'copy' : 'none';
  dropZone.classList.toggle('is-dragging', overDropZone);
});
dropZone.addEventListener('dragleave', (event) => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('is-dragging');
});
window.addEventListener('drop', (event) => {
  const files = event.dataTransfer?.files;
  if (!files?.length) return;
  event.preventDefault();
  dropZone.classList.remove('is-dragging');
  if (dropZone.contains(event.target)) addFiles(files);
});

clearButton.addEventListener('click', clearAll);
zipButton.addEventListener('click', downloadZip);
document.querySelector('#close-preview').addEventListener('click', () => preview.close());
preview.addEventListener('close', () => previewImage.removeAttribute('src'));
