import type { FastifyInstance } from 'fastify';
import { WebSocket as WsWebSocket } from 'ws';
import type { AppContext } from '../context';
import { ApiError } from '../lib/errors';
import { isAllowedOrigin } from '../lib/origin';

const VALID_CLOSE_CODES = new Set([1000, 1001, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014]);

function safeCloseCode(code: number): number {
  return VALID_CLOSE_CODES.has(code) ? code : 1011;
}

function queryValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

export async function registerTerminalRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/ws/terminal', { websocket: true }, (browserSocket, request) => {
    const token = context.auth.getTokenFromRequest(request);
    const session = context.auth.getSessionByToken(token);
    if (!session) {
      browserSocket.close(4401, 'Unauthorized');
      return;
    }
    if (!isAllowedOrigin(request.headers.origin, request, context.config.webOrigin)) {
      browserSocket.close(4403, 'Origin not allowed');
      return;
    }
    const query = request.query as Record<string, unknown>;
    const projectId = queryValue(query.projectId);
    const cwd = queryValue(query.cwd);
    const terminalId = queryValue(query.terminalId);
    const sinceRaw = queryValue(query.since);
    if (!projectId) {
      browserSocket.close(4400, 'projectId is required');
      return;
    }
    if (terminalId !== undefined && !/^[A-Za-z0-9._-]{1,128}$/.test(terminalId)) {
      browserSocket.close(4400, 'Invalid terminalId');
      return;
    }
    const since =
      sinceRaw !== undefined && /^\d{1,12}$/.test(sinceRaw) ? Number(sinceRaw) : undefined;
    try {
      context.projects.get(projectId);
    } catch (error) {
      const status = error instanceof ApiError ? error.statusCode : 500;
      browserSocket.close(status === 404 ? 4404 : 1011, 'Project not found');
      return;
    }

    const url = context.runner.terminalWebSocketUrl(projectId, cwd, terminalId, since);
    let runnerSocket: WsWebSocket;
    try {
      runnerSocket = new WsWebSocket(url, {
        headers: context.runner.websocketHeaders(),
        handshakeTimeout: 15_000,
        maxPayload: 256 * 1024,
      });
    } catch {
      browserSocket.close(1011, 'Runner unavailable');
      return;
    }

    let closed = false;
    const queued: string[] = [];

    const closeBoth = (code = 1000, reason = ''): void => {
      if (closed) return;
      closed = true;
      try {
        if (browserSocket.readyState === 1 || browserSocket.readyState === 0) {
          browserSocket.close(safeCloseCode(code), reason.slice(0, 120));
        }
      } catch {
        // Ignore close errors.
      }
      try {
        if (runnerSocket.readyState === WsWebSocket.OPEN || runnerSocket.readyState === WsWebSocket.CONNECTING) {
          runnerSocket.close();
        }
      } catch {
        // Ignore close errors.
      }
    };

    browserSocket.on('message', (data) => {
      const text = data.toString();
      if (runnerSocket.readyState === WsWebSocket.OPEN) {
        runnerSocket.send(text);
      } else if (runnerSocket.readyState === WsWebSocket.CONNECTING) {
        if (queued.length < 100) queued.push(text);
      } else {
        closeBoth(1011, 'Runner disconnected');
      }
    });

    browserSocket.on('close', (code, reason) => {
      if (!closed) {
        closed = true;
        try {
          runnerSocket.close();
        } catch {
          // Ignore close errors.
        }
      }
    });
    browserSocket.on('error', () => closeBoth(1011, 'Browser socket error'));

    runnerSocket.on('open', () => {
      for (const message of queued.splice(0)) {
        if (runnerSocket.readyState === WsWebSocket.OPEN) runnerSocket.send(message);
      }
    });
    runnerSocket.on('message', (data) => {
      if (closed || browserSocket.readyState !== 1) return;
      try {
        browserSocket.send(data.toString());
      } catch {
        closeBoth(1011, 'Terminal forwarding failed');
      }
    });
    runnerSocket.on('close', (code, reason) => {
      closeBoth(code === 1006 ? 1011 : safeCloseCode(code), reason.toString().slice(0, 120));
    });
    runnerSocket.on('error', () => {
      if (closed) return;
      if (browserSocket.readyState === 1) {
        try {
          browserSocket.send(
            JSON.stringify({
              type: 'error',
              code: 'TERMINAL_UNAVAILABLE',
              message: 'The terminal sandbox is unavailable.',
            }),
          );
        } catch {
          // Ignore send errors.
        }
      }
      closeBoth(1011, 'Runner connection failed');
    });
  });
}
