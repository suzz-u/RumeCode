import type { FastifyInstance } from 'fastify';
import {
  loginSchema,
  providerDraftSchema,
  setupSchema,
} from '@rumecode/shared';
import { APP_VERSION, APP_NAME } from '@rumecode/shared';
import type { AppContext } from '../context';
import { unauthorized } from '../lib/errors';
import { parseBody } from '../lib/http';

export async function registerPublicRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/health', async () => ({
    status: 'ok',
    service: 'rumecode-api',
    name: APP_NAME,
    version: APP_VERSION,
  }));

  app.get('/api/setup/status', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async () => {
    return context.auth.setupStatus();
  });

  app.post(
    '/api/setup/provider-test',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request) => {
      if (!context.auth.setupStatus().needsSetup) {
        const session = context.auth.getSessionByToken(
          context.auth.getTokenFromRequest(request),
        );
        if (!session) throw unauthorized('Sign in to test a provider after setup.');
      }
      const input = parseBody(request, providerDraftSchema);
      return context.providers.testDraft(input);
    },
  );

  app.post(
    '/api/setup',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (request) => {
      const input = parseBody(request, setupSchema);
      await context.setup.run(input);
      return { ok: true };
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const input = parseBody(request, loginSchema);
      const userAgent =
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : null;
      const result = await context.auth.login(input.username, input.password, userAgent);
      context.auth.setSessionCookie(reply, result.token, result.expiresAt);
      return { user: result.user };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    context.auth.logout(request);
    context.auth.clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request) => {
    const setup = context.auth.setupStatus();
    if (setup.needsSetup) return { needsSetup: true, user: null };
    const session = context.auth.getSessionByToken(
      context.auth.getTokenFromRequest(request),
    );
    return { needsSetup: false, user: session?.user ?? null };
  });
}
