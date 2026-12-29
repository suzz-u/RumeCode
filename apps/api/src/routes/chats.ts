import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  approvalDecisionSchema,
  chatCreateSchema,
  chatSendSchema,
  chatUpdateSchema,
} from '@rumecode/shared';
import type { AppContext } from '../context';
import { parseBody, queryNumber, queryString, routeString } from '../lib/http';

const duplicateSchema = z.object({
  branch: z.boolean().optional().default(false),
});

export async function registerChatRoutes(
  app: FastifyInstance,
  context: AppContext,
): Promise<void> {
  const sseClients = new Set<ServerResponse>();
  app.addHook('onClose', async () => {
    for (const response of sseClients) {
      try {
        response.end();
      } catch {
        // The connection may already be closed.
      }
    }
    sseClients.clear();
  });

  app.get('/api/chats', async (request) => {
    const q = queryString(request, 'q');
    const projectId = queryString(request, 'projectId');
    const limit = queryNumber(request, 'limit');
    return {
      chats: context.chats.list({
        q,
        projectId: projectId || undefined,
        limit,
      }),
    };
  });

  app.post('/api/chats', async (request) => {
    const input = parseBody(request, chatCreateSchema);
    return { chat: context.chats.create(input) };
  });

  app.get('/api/chats/:id', async (request) => {
    return context.chats.getDetails(routeString(request, 'id'));
  });

  app.patch('/api/chats/:id', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, chatUpdateSchema);
    return { chat: context.chats.update(id, input) };
  });

  app.delete('/api/chats/:id', async (request) => {
    const id = routeString(request, 'id');
    context.chats.delete(id);
    return { ok: true };
  });

  app.post('/api/chats/:id/clear', async (request) => {
    return { chat: context.chats.clear(routeString(request, 'id')) };
  });

  app.post('/api/chats/:id/duplicate', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, duplicateSchema);
    return { chat: context.chats.duplicate(id, { branch: input.branch }) };
  });

  app.post(
    '/api/chats/:id/messages',
    { bodyLimit: 40 * 1024 * 1024 },
    async (request, reply) => {
      const id = routeString(request, 'id');
      const input = parseBody(request, chatSendSchema);
      const result = await context.chats.sendMessage(id, input);
      return reply.code(202).send(result);
    },
  );

  app.get('/api/chats/:id/events', async (request, reply) => {
    const id = routeString(request, 'id');
    // Validate the chat before taking over the response stream.
    context.chats.getDetails(id);

    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write('retry: 3000\n\n');
    response.write(': connected\n\n');

    let closed = false;
    let unsubscribe: (() => void) | null = null;
    const writeEvent = (event: {
      id: number;
      type: string;
      data: unknown;
    }): void => {
      if (closed || response.writableEnded || response.destroyed) return;
      try {
        response.write(
          `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`,
        );
      } catch {
        cleanup();
      }
    };
    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(keepalive);
      sseClients.delete(response);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };
    const keepalive = setInterval(() => {
      if (closed || response.writableEnded || response.destroyed) return;
      try {
        response.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, 15_000);
    keepalive.unref?.();

    const lastEventId =
      typeof request.headers['last-event-id'] === 'string'
        ? request.headers['last-event-id']
        : undefined;
    unsubscribe = context.events.subscribe(
      id,
      (event) => writeEvent(event),
      lastEventId,
    );
    sseClients.add(response);
    response.on('close', cleanup);
    response.on('error', cleanup);
  });

  app.post('/api/chats/:id/stop', async (request) => {
    const id = routeString(request, 'id');
    context.agent.stop(id);
    return { ok: true };
  });

  app.post('/api/chats/:id/resume', async (request) => {
    const id = routeString(request, 'id');
    context.agent.resume(id);
    return { ok: true };
  });

  app.post('/api/chats/:id/regenerate', async (request) => {
    const id = routeString(request, 'id');
    return context.chats.regenerateLast(id);
  });

  app.post('/api/chats/:id/compact', async (request) => {
    const id = routeString(request, 'id');
    return context.agent.compactChat(id);
  });

  app.post('/api/chats/:id/approvals/:toolCallId', async (request) => {
    const id = routeString(request, 'id');
    const toolCallId = routeString(request, 'toolCallId');
    const input = parseBody(request, approvalDecisionSchema);
    return {
      toolCall: context.agent.approveToolCall(id, toolCallId, input.decision),
    };
  });

  app.post('/api/chats/:id/approvals', async (request) => {
    const id = routeString(request, 'id');
    const input = parseBody(request, approvalDecisionSchema);
    const count = context.agent.approveAllPending(id, input.decision);
    return { count };
  });

  app.get('/api/chats/:id/export', async (request, reply) => {
    const id = routeString(request, 'id');
    const format = queryString(request, 'format') ?? 'md';
    if (format === 'json') {
      const details = context.chats.getDetails(id);
      await reply
        .header('content-type', 'application/json; charset=utf-8')
        .header('content-disposition', `attachment; filename="chat-${id}.json"`)
        .header('cache-control', 'no-store')
        .send(JSON.stringify(details, null, 2));
      return;
    }
    const markdown = context.chats.exportMarkdown(id);
    await reply
      .header('content-type', 'text/markdown; charset=utf-8')
      .header('content-disposition', `attachment; filename="chat-${id}.md"`)
      .header('cache-control', 'no-store')
      .send(markdown);
  });
}
