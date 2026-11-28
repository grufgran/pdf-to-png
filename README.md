# PDF to PNG Converter

**[Open the PDF to PNG Converter](https://grufgran.github.io/pdf-to-png/)**

Convert PDF pages to PNG images in your browser. Drop one or more PDFs onto the converter or choose them with the file picker. Conversion starts automatically, with one PNG per page and results grouped by source document. Additional files can be added at any time.

To use the hosted converter, open the link above in your browser, choose a DPI, and add your PDFs. Use the controls on each result to preview, download, or copy the PNG, or select **Download all as ZIP** to save the batch. No installation or account is required.

- Choose 100, 150, 200, or 300 DPI. The default is 200 DPI. A change applies to the next files you add.
- Open larger previews, download individual PNGs, copy images in browsers that support image clipboard access, or download a ZIP of all successful conversions.
- Output names retain the source name and add `_page-1`, `_page-2`, and so on for multi-page documents. Collisions add ` (2)`, ` (3)`, and so on before `.png`.
- Clear all cancels pending conversion and releases the current results. The interface supports keyboard navigation, narrow screens, and the system light or dark theme.

## Privacy and limits

The application reads selected files using the browser File API and generates images using PDF.js and Canvas. It makes no uploads and has no backend, analytics, cookies, or persistent document storage. A browser loads the app and its dependencies from the static host, which can log ordinary page and asset requests. Clipboard copies and downloads are managed by the browser and operating system and can outlive the session.

Password-protected PDFs and interactive XFA forms are unsupported. Documents and PNG results use browser memory during conversion. Each output canvas is limited to 32 million pixels and 16,384 pixels per side. Large batches and ZIP generation can also reach device memory limits. Try a lower DPI for oversized pages or download images individually if ZIP creation fails. Browsers can apply their own naming rules when writing to disk. Copying an image requires a secure context (HTTPS or loopback) and browser clipboard permission.

## Third-party libraries

- [PDF.js 6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438), Apache-2.0. The compatibility build of the browser module, matching document and renderer workers, CMaps, standard fonts, ICC profile and image decoding resources come from the pinned `pdfjs-dist` distribution. See `lib/pdfjs/LICENSE`, `lib/pdfjs/LICENSE-core-js`, and the notices next to the supporting resources.
- [JSZip 3.10.2](https://www.npmjs.com/package/jszip/v/3.10.2), used under the MIT option of its dual license. The official browser bundle and license notices are in `lib/jszip/`.

Both libraries are served from the repository. The app has no runtime CDN dependencies or build step.

## Run locally on Windows

From PowerShell in the repository, with Node.js 24 or newer installed:

```powershell
node tests/dev-server.mjs 8000
```

Open `http://127.0.0.1:8000/` in Chrome, Edge, or Firefox. Press `Ctrl+C` in PowerShell when finished. If you already have Python 3, `py -3 -m http.server 8000 --bind 127.0.0.1` is another way to serve the repository. Use HTTP for local testing so the page can load JavaScript modules and workers.

## Run browser tests on Windows

The tests generate synthetic documents in memory and start a loopback-only server under a `/pdf-to-png/` project path. Install the test runner in a temporary folder. The application itself needs no npm install.

```powershell
$testDeps = Join-Path $env:TEMP 'pdf-to-png-tests'
npm.cmd install --prefix $testDeps --no-save --no-package-lock playwright@1.62.1
$env:PLAYWRIGHT_MODULE = Join-Path $testDeps 'node_modules\playwright'

$env:BROWSER_CHANNEL = 'chrome'
node --test tests/browser.test.mjs

$env:BROWSER_CHANNEL = 'msedge'
node --test tests/browser.test.mjs

& "$testDeps\node_modules\.bin\playwright.cmd" install firefox
$env:BROWSER_CHANNEL = 'firefox'
node --test tests/browser.test.mjs
```

Chrome and Edge runs use the installed browsers. Playwright installs a Firefox build for automated testing.

## Test manually on Windows

Generate two synthetic PDFs in your temp folder. The command prints the folder path.

```powershell
node --input-type=module -e "import { mkdirSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'; import { makePdf } from './tests/fixtures.mjs'; const dir = join(process.env.TEMP, 'pdf-to-png-fixtures'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, '\u00c5rs\u00f6versikt.pdf'), makePdf()); writeFileSync(join(dir, 'Scan.pdf'), makePdf([[144,216],[216,144]], { scan: true })); console.log(dir);"
```

1. Open the hosted converter using the link above, or start the local server to test a local copy. Select `Årsöversikt.pdf` using the file picker. At 200 DPI, the page should be 400 × 600 px and the ZIP should be named `Årsöversikt.zip`.
2. Change the DPI to 150 and drag `Scan.pdf` onto the drop area. It should add two pages, 300 × 450 px and 450 × 300 px. The previous document should remain at 200 DPI.
3. Open a thumbnail, download an individual PNG, and paste a copied image into another application if the Copy image button is available. Add `Scan.pdf` again and check for numbered filename suffixes.
4. Download `pdf-to-png.zip` and check that it contains all five PNGs. Use Clear all and confirm that the results disappear and ZIP download is disabled.
5. Repeat at a narrow window width and with the system dark theme. In browser developer tools, the network log should show only same-origin static asset requests and local blob URLs.

## GitHub Pages

In the repository, open **Settings → Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **main** and **/ (root)**, and click **Save**. GitHub Pages serves the static files directly from the repository root. The app uses relative URLs so it works under `/pdf-to-png/`. No server process or build command is required.

To publish a future update, merge or push the approved changes to `main`. GitHub Pages deploys from the branch automatically. Check the Pages deployment in the repository's **Actions** tab, then open the live app and verify it with synthetic PDFs. Release tags record versions. The deployed revision follows `main`.
