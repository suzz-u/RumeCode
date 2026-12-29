import type { FastifyInstance } from 'fastify';
import { promptTemplateCreateSchema } from '@rumecode/shared';
import type { AppContext } from '../context';
import { parseBody, routeString } from '../lib/http';

export async function registerPromptTemplateRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  app.get('/api/prompt-templates', async () => ({
    templates: context.promptTemplates.list(),
  }));

  app.post('/api/prompt-templates', async (request) => {
    const input = parseBody(request, promptTemplateCreateSchema);
    return { template: context.promptTemplates.create(input) };
  });

  app.delete('/api/prompt-templates/:id', async (request) => {
    const id = routeString(request, 'id');
    context.promptTemplates.delete(id);
    return { ok: true };
  });
}
