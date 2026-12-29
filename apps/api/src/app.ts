import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { redactSecrets } from '@rumecode/security';
import type { AppContext } from './context';
import { ApiError, badRequest, unauthorized } from './lib/errors';
import { isAllowedOrigin } from './lib/origin';
import { registerPublicRoutes } from './routes/public';
import { registerProviderRoutes } from './routes/providers';
import { registerProjectRoutes } from './routes/projects';
import { registerPromptTemplateRoutes } from './routes/prompt-templates';
import { registerChatRoutes } from './routes/chats';
import { registerSystemRoutes } from './routes/system';
import { registerTerminalRoutes } from './routes/terminal';

const PUBLIC_PATHS = new Set([
  '/api/setup/status',
  '/api/setup/provider-test',
  '/api/setup',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
]);

function publicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname);
}

function pathnameOf(url: string): string {
  return url.split('?')[0] ?? '/';
}

export async function buildApiApp(context: AppContext): Promise<FastifyInstance> {
  const { config } = context;
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
    },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: config.trustProxy,
  });

  await app.register(cookie);
  await app.register(cors, {
    credentials: true,
    origin: (origin, callback) => {
      if (!origin || origin === config.webOrigin.replace(/\/+$/, '')) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  });
  await app.register(rateLimit, {
    global: true,
    max: 1200,
    timeWindow: '1 minute',
    allowList: [],
  });
  await app.register(websocket, {
    options: { maxPayload: 256 * 1024 },
  });

  app.addContentTypeParser(
    'application/zip',
    { parseAs: 'buffer' },
    (_request, payload, done) => done(null, payload),
  );
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_request, payload, done) => done(null, payload),
  );

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    return payload;
  });

  app.addHook('onRequest', async (request) => {
    const pathname = pathnameOf(request.url);
    if (
      pathname.startsWith('/api/') &&
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.method !== 'OPTIONS'
    ) {
      const origin =
        typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      if (!isAllowedOrigin(origin, request, config.webOrigin)) {
        throw new ApiError(403, 'CSRF_ORIGIN', 'The request origin is not allowed.');
      }
    }

    if (!pathname.startsWith('/api/') || publicPath(pathname) || request.method === 'OPTIONS') {
      return;
    }
    const session = context.auth.authenticate(request);
    request.authUser = session.user;
    request.authSessionId = session.sessionId;
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({
      error: { code: 'NOT_FOUND', message: 'Route not found.' },
    });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (reply.sent) return;
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'The server could not complete the request.';
    let details: string | null = null;
    let extra: Record<string, unknown> = {};

    if (error instanceof ApiError) {
      status = error.statusCode;
      code = error.code;
      message = error.message;
      details = error.details;
      extra = error.extra ?? {};
    } else {
      const maybeStatus = (error as { statusCode?: number }).statusCode;
      if (maybeStatus === 429) {
        status = 429;
        code = 'RATE_LIMITED';
        message = 'Too many requests. Wait a moment and try again.';
      } else if (maybeStatus === 413 || code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        status = 413;
        code = 'REQUEST_TOO_LARGE';
        message = 'The request body is too large.';
      } else if (maybeStatus === 400) {
        status = 400;
        code = 'BAD_REQUEST';
        message = error.message;
        details = error.message;
      } else if (maybeStatus === 415) {
        status = 415;
        code = 'UNSUPPORTED_MEDIA_TYPE';
        message = 'The request content type is not supported.';
      }
    }

    const safeMessage = redactSecrets(message).slice(0, 4000);
    const safeDetails = details === null ? null : redactSecrets(details).slice(0, 8000);
    if (status >= 500) {
      request.log.error(
        {
          code,
          message: redactSecrets(
            error instanceof Error ? error.message : 'Unexpected server error',
          ).slice(0, 1000),
        },
        'api request failed',
      );
    }
    const body: Record<string, unknown> = {
      ...extra,
      code,
      message: safeMessage,
      ...(safeDetails !== null ? { details: safeDetails } : {}),
    };
    void reply.code(status).send({ error: body });
  });

  await registerPublicRoutes(app, context);
  await registerProviderRoutes(app, context);
  await registerProjectRoutes(app, context);
  await registerPromptTemplateRoutes(app, context);
  await registerChatRoutes(app, context);
  await registerSystemRoutes(app, context);
  await registerTerminalRoutes(app, context);

  return app;
}

export { badRequest, unauthorized };
