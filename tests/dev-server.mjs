import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname } from 'node:path';

const root = new URL('../', import.meta.url);
const appFiles = new Set(['index.html', 'style.css', 'app.js', 'favicon.svg']);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

export async function serve(port = 0, prefix = '/') {
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, 'http://localhost');
      if (!['GET', 'HEAD'].includes(request.method) || !pathname.startsWith(prefix)) {
        response.writeHead(404).end();
        return;
      }
      const file = decodeURIComponent(pathname.slice(prefix.length)) || 'index.html';
      if ((!appFiles.has(file) && !/^lib\/(?:[\w.-]+\/)*[\w.-]+$/.test(file)) ||
          file.split('/').some((segment) => segment === '..' || segment === '.')) {
        response.writeHead(404).end();
        return;
      }
      const data = await readFile(fileURLToPath(new URL(file, root)));
      response.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      }).end(request.method === 'HEAD' ? undefined : data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(Number(process.argv[2] ?? 8000));
  console.log(`Local URL ${url}`);
}
