import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import next from 'next';
import httpProxy from 'http-proxy';

const port = Number(process.env.RUMECODE_WEB_PORT ?? 18080) || 18080;
const hostname = process.env.HOSTNAME || '0.0.0.0';
const apiInternalUrl = (process.env.RUMECODE_API_INTERNAL_URL || 'http://127.0.0.1:18081').replace(/\/+$/, '');
const dev = process.env.NODE_ENV !== 'production';
const webRoot = path.dirname(fileURLToPath(import.meta.url));
const monacoRoot = path.join(webRoot, 'public', 'monaco');
const MONACO_MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function serveMonacoAsset(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const rawPath = (request.url ?? '').split('?')[0] ?? '';
  if (!rawPath.startsWith('/monaco/')) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath.slice('/monaco/'.length));
  } catch {
    return false;
  }
  if (!decoded || decoded.includes('\0')) return false;
  const relative = path.posix.normalize(decoded.replaceAll('\\', '/'));
  if (!relative || relative === '.' || relative.startsWith('..') || path.posix.isAbsolute(relative)) {
    return false;
  }
  const filePath = path.resolve(monacoRoot, ...relative.split('/'));
  if (filePath !== monacoRoot && !filePath.startsWith(`${monacoRoot}${path.sep}`)) {
    return false;
  }
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const contentType =
    MONACO_MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const hashedAsset = /[.-][A-Za-z0-9_-]{8}\.(?:js|css)$/.test(path.basename(filePath));
  const cacheControl = hashedAsset
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  if (request.headers['if-none-match'] === etag) {
    response.writeHead(304, { 'cache-control': cacheControl, etag });
    response.end();
    return true;
  }
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': String(stat.size),
    'cache-control': cacheControl,
    etag,
  });
  if (request.method === 'HEAD') {
    response.end();
    return true;
  }
  const stream = createReadStream(filePath);
  stream.on('error', () => {
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    }
    if (!response.writableEnded) response.end();
  });
  stream.pipe(response);
  return true;
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

const proxy = httpProxy.createProxyServer({
  target: apiInternalUrl,
  changeOrigin: false,
  ws: true,
  xfwd: false,
});

proxy.on('error', (_error, _request, response) => {
  if (!response) return;
  if (typeof response.writeHead === 'function') {
    if (!response.headersSent) {
      response.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    }
    if (!response.writableEnded) {
      response.end(
        JSON.stringify({
          error: {
            code: 'API_UNAVAILABLE',
            message: 'The RumeCode API is not reachable yet.',
          },
        }),
      );
    }
  } else if (typeof response.destroy === 'function') {
    response.destroy();
  }
});

const server = createServer((request, response) => {
  if (request.url?.startsWith('/api/')) {
    proxy.web(request, response);
    return;
  }
  if (serveMonacoAsset(request, response)) return;
  void handle(request, response);
});

let nextUpgradeHandler = null;
try {
  if (typeof app.getUpgradeHandler === 'function') {
    nextUpgradeHandler = app.getUpgradeHandler();
  }
} catch {
  nextUpgradeHandler = null;
}

server.on('upgrade', (request, socket, head) => {
  if (request.url?.startsWith('/ws/')) {
    proxy.ws(request, socket, head);
    return;
  }
  if (nextUpgradeHandler) {
    nextUpgradeHandler(request, socket, head);
  } else {
    socket.destroy();
  }
});

server.listen(port, hostname, () => {
  console.log(
    `RumeCode web listening on http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${port}`,
  );
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
