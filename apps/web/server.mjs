import { createServer } from 'node:http';
import next from 'next';
import httpProxy from 'http-proxy';

const port = Number(process.env.RUMECODE_WEB_PORT ?? 18080) || 18080;
const hostname = process.env.HOSTNAME || '0.0.0.0';
const apiInternalUrl = (process.env.RUMECODE_API_INTERNAL_URL || 'http://127.0.0.1:18081').replace(/\/+$/, '');
const dev = process.env.NODE_ENV !== 'production';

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
