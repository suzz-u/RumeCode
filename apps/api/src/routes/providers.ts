import type { FastifyInstance } from 'fastify';
import {
  modelInputSchema,
  modelUpdateSchema,
  providerCreateSchema,
  providerDraftSchema,
  providerModelImportSchema,
  providerUpdateSchema,
} from '@rumecode/shared';
import type { AppContext } from '../context';
import { parseBody, routeString } from '../lib/http';

export async function registerProviderRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/api/providers', async () => ({ providers: context.providers.list() }));

  app.post('/api/providers', async (request) => {
    const input = parseBody(request, providerCreateSchema);
    return { provider: context.providers.create(input) };
  });

  app.post('/api/providers/test', async (request) => {
    const input = parseBody(request, providerDraftSchema);
    return context.providers.testDraft(input);
  });

  app.patch('/api/providers/:id', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, providerUpdateSchema);
    return { provider: context.providers.update(id, input) };
  });

  app.delete('/api/providers/:id', async (request) => {
    const id = routeString(request, 'id');
    context.providers.delete(id);
    return { ok: true };
  });

  app.post('/api/providers/:id/test', async (request) => {
    const id = routeString(request, 'id');
    return context.providers.testExisting(id);
  });

  app.get('/api/providers/:id/models/discover', async (request) => {
    const id = routeString(request, 'id');
    const models = await context.providers.fetchDiscoveredModels(id);
    return { models };
  });

  app.post(
    '/api/providers/:id/models/import',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const id = routeString(request, 'id');
      const input = parseBody(request, providerModelImportSchema);
      return context.models.importFromProvider(id, input.modelIds);
    },
  );

  app.get('/api/providers/:id/limits', async (request) => {
    const id = routeString(request, 'id');
    return context.providers.quota(id);
  });

  app.get('/api/models', async () => ({ models: context.models.list() }));

  app.post('/api/models', async (request) => {
    const input = parseBody(request, modelInputSchema);
    return { model: context.models.create(input) };
  });

  app.patch('/api/models/:id', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, modelUpdateSchema);
    return { model: context.models.update(id, input) };
  });

  app.delete('/api/models/:id', async (request) => {
    const id = routeString(request, 'id');
    context.models.delete(id);
    return { ok: true };
  });
}
