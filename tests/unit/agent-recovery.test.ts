import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  agentRuns as agentRunsTable,
  chats as chatsTable,
  messages as messagesTable,
  openDatabase,
  toolCalls as toolCallsTable,
  type DatabaseHandle,
  type RumeDatabase,
} from '../../packages/database/src/index';
import { ApiError } from '../../apps/api/src/lib/errors';
import { ChatEventBus } from '../../apps/api/src/lib/event-bus';
import { AgentRunner } from '../../apps/api/src/services/agent-runner';
import type { ModelService } from '../../apps/api/src/services/models';
import type { ProjectService } from '../../apps/api/src/services/projects';
import type { ToolExecutor } from '../../apps/api/src/services/tool-executor';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

function insertChat(
  db: RumeDatabase,
  input: {
    id: string;
    status: string;
    summary?: string | null;
    summaryThroughMessageId?: string | null;
  },
): void {
  const now = Date.now();
  db.insert(chatsTable)
    .values({
      id: input.id,
      projectId: null,
      title: input.id,
      mode: 'ask',
      modelId: null,
      maxCostUsd: null,
      pinned: false,
      parentId: null,
      summary: input.summary ?? null,
      summaryThroughMessageId: input.summaryThroughMessageId ?? null,
      status: input.status,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function insertMessage(
  db: RumeDatabase,
  input: {
    id: string;
    chatId: string;
    role: string;
    content: string;
    status?: string;
    toolCallsJson?: string | null;
    toolCallId?: string | null;
    name?: string | null;
    createdAt?: number;
  },
): void {
  db.insert(messagesTable)
    .values({
      id: input.id,
      chatId: input.chatId,
      role: input.role,
      content: input.content,
      reasoning: null,
      toolCallsJson: input.toolCallsJson ?? null,
      toolCallId: input.toolCallId ?? null,
      name: input.name ?? null,
      status: input.status ?? 'complete',
      modelDbId: null,
      providerName: null,
      promptTokens: null,
      completionTokens: null,
      cachedTokens: null,
      costUsd: null,
      durationMs: null,
      ttftMs: null,
      finishReason: null,
      errorCode: null,
      errorMessage: null,
      attachmentsJson: null,
      contextJson: null,
      createdAt: input.createdAt ?? Date.now(),
    })
    .run();
}

function insertRun(
  db: RumeDatabase,
  input: {
    id: string;
    chatId: string;
    status: string;
    startedAt: number;
    activeMs?: number;
    segmentStartedAt?: number | null;
  },
): void {
  db.insert(agentRunsTable)
    .values({
      id: input.id,
      chatId: input.chatId,
      status: input.status,
      steps: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      consecutiveErrors: 0,
      activeMs: input.activeMs ?? 0,
      startedAt: input.startedAt,
      segmentStartedAt: input.segmentStartedAt ?? null,
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
    })
    .run();
}

function insertToolCall(
  db: RumeDatabase,
  input: {
    id: string;
    chatId: string;
    messageId: string;
    toolCallId: string;
    name: string;
    status: string;
    argumentsJson?: string;
    result?: string | null;
    startedAt?: number | null;
    completedAt?: number | null;
  },
): void {
  db.insert(toolCallsTable)
    .values({
      id: input.id,
      chatId: input.chatId,
      messageId: input.messageId,
      toolCallId: input.toolCallId,
      name: input.name,
      argumentsJson: input.argumentsJson ?? '{}',
      status: input.status,
      result: input.result ?? null,
      error: null,
      exitCode: null,
      durationMs: null,
      checkpointId: null,
      createdAt: Date.now(),
      startedAt: input.startedAt ?? null,
      completedAt: input.completedAt ?? null,
    })
    .run();
}

function createRunner(
  db: RumeDatabase,
  overrides: {
    models?: ModelService;
    projects?: ProjectService;
    tools?: ToolExecutor;
  } = {},
): AgentRunner {
  return new AgentRunner(
    db,
    overrides.models ?? ({} as ModelService),
    overrides.projects ?? ({} as ProjectService),
    overrides.tools ?? ({} as ToolExecutor),
    new ChatEventBus(),
  );
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out while waiting for the agent run to settle.');
}

describe('agent run recovery after API restart', () => {
  it('pauses orphaned running and queued runs independently with a restart reason', () => {
    handle = openDatabase(':memory:');
    const db = handle.db;

    insertChat(db, {
      id: 'chat-tools',
      status: 'running',
      summary: 'saved summary',
      summaryThroughMessageId: 'm-tools-user',
    });
    insertMessage(db, {
      id: 'm-tools-user',
      chatId: 'chat-tools',
      role: 'user',
      content: 'run a tool',
    });
    insertMessage(db, {
      id: 'm-tools-assistant',
      chatId: 'chat-tools',
      role: 'assistant',
      content: 'calling tools',
      toolCallsJson: JSON.stringify([
        { id: 'call-running', name: 'read_file', arguments: { path: 'a.txt' } },
        { id: 'call-done', name: 'read_file', arguments: { path: 'b.txt' } },
        { id: 'call-wait', name: 'read_file', arguments: { path: 'c.txt' } },
        { id: 'call-pending', name: 'read_file', arguments: { path: 'd.txt' } },
      ]),
    });
    insertMessage(db, {
      id: 'm-tools-done',
      chatId: 'chat-tools',
      role: 'tool',
      content: 'done result',
      toolCallId: 'call-done',
      name: 'read_file',
    });
    insertToolCall(db, {
      id: 'tc-running',
      chatId: 'chat-tools',
      messageId: 'm-tools-assistant',
      toolCallId: 'call-running',
      name: 'read_file',
      status: 'running',
      startedAt: 2500,
    });
    insertToolCall(db, {
      id: 'tc-done',
      chatId: 'chat-tools',
      messageId: 'm-tools-assistant',
      toolCallId: 'call-done',
      name: 'read_file',
      status: 'completed',
      result: 'done result',
      completedAt: 2600,
    });
    insertToolCall(db, {
      id: 'tc-wait',
      chatId: 'chat-tools',
      messageId: 'm-tools-assistant',
      toolCallId: 'call-wait',
      name: 'read_file',
      status: 'pending_approval',
    });
    insertToolCall(db, {
      id: 'tc-pending',
      chatId: 'chat-tools',
      messageId: 'm-tools-assistant',
      toolCallId: 'call-pending',
      name: 'read_file',
      status: 'pending',
    });
    insertRun(db, {
      id: 'run-tools',
      chatId: 'chat-tools',
      status: 'running',
      startedAt: 1000,
      activeMs: 500,
      segmentStartedAt: 2000,
    });

    insertChat(db, { id: 'chat-queued', status: 'queued' });
    insertMessage(db, {
      id: 'm-queued-user',
      chatId: 'chat-queued',
      role: 'user',
      content: 'queued request',
    });
    insertRun(db, {
      id: 'run-queued',
      chatId: 'chat-queued',
      status: 'queued',
      startedAt: 3000,
    });

    insertChat(db, { id: 'chat-stream', status: 'running' });
    insertMessage(db, {
      id: 'm-stream-user',
      chatId: 'chat-stream',
      role: 'user',
      content: 'answer me',
    });
    insertMessage(db, {
      id: 'm-stream-assistant',
      chatId: 'chat-stream',
      role: 'assistant',
      content: 'partial answer',
      status: 'streaming',
    });
    insertRun(db, {
      id: 'run-stream',
      chatId: 'chat-stream',
      status: 'running',
      startedAt: 3500,
      segmentStartedAt: 3600,
    });

    insertChat(db, { id: 'chat-approval', status: 'awaiting_approval' });
    insertMessage(db, {
      id: 'm-approval-assistant',
      chatId: 'chat-approval',
      role: 'assistant',
      content: 'waiting',
    });
    insertToolCall(db, {
      id: 'tc-approval',
      chatId: 'chat-approval',
      messageId: 'm-approval-assistant',
      toolCallId: 'call-approval',
      name: 'read_file',
      status: 'pending_approval',
    });
    insertRun(db, {
      id: 'run-approval',
      chatId: 'chat-approval',
      status: 'awaiting_approval',
      startedAt: 4000,
    });

    insertChat(db, { id: 'chat-idle', status: 'idle' });
    insertRun(db, {
      id: 'run-completed',
      chatId: 'chat-idle',
      status: 'completed',
      startedAt: 4500,
    });

    const agent = createRunner(db);
    agent.recoverInterruptedRuns();

    const chats = db.select().from(chatsTable).all();
    const runs = db.select().from(agentRunsTable).all();
    const messages = db.select().from(messagesTable).all();
    const toolCalls = db.select().from(toolCallsTable).all();
    const chatById = new Map(chats.map((row) => [row.id, row]));
    const runById = new Map(runs.map((row) => [row.id, row]));
    const messageById = new Map(messages.map((row) => [row.id, row]));
    const toolById = new Map(toolCalls.map((row) => [row.id, row]));

    for (const chatId of ['chat-tools', 'chat-queued', 'chat-stream']) {
      const chat = chatById.get(chatId);
      expect(chat?.status).toBe('paused');
      expect(chat?.errorCode).toBe('API_RESTARTED');
      expect(chat?.errorMessage).toContain('restarted');
    }
    expect(chatById.get('chat-tools')?.summary).toBe('saved summary');
    expect(chatById.get('chat-tools')?.summaryThroughMessageId).toBe('m-tools-user');
    expect(chatById.get('chat-approval')?.status).toBe('awaiting_approval');
    expect(chatById.get('chat-approval')?.errorCode).toBeNull();
    expect(chatById.get('chat-idle')?.status).toBe('idle');

    for (const runId of ['run-tools', 'run-queued', 'run-stream']) {
      const run = runById.get(runId);
      expect(run?.status).toBe('paused');
      expect(run?.errorCode).toBe('API_RESTARTED');
      expect(run?.errorMessage).toContain('restarted');
      expect(run?.segmentStartedAt).toBeNull();
      expect(run?.finishedAt).toBeNull();
    }
    expect(runById.get('run-tools')?.activeMs).toBeGreaterThanOrEqual(500);
    expect(runById.get('run-queued')?.activeMs).toBe(0);
    expect(runById.get('run-approval')?.status).toBe('awaiting_approval');
    expect(runById.get('run-approval')?.errorCode).toBeNull();
    expect(runById.get('run-completed')?.status).toBe('completed');

    const streaming = messageById.get('m-stream-assistant');
    expect(streaming?.status).toBe('error');
    expect(streaming?.errorCode).toBe('API_RESTARTED');
    expect(streaming?.errorMessage).toContain('restarted');
    expect(streaming?.content).toBe('partial answer');
    expect(messageById.get('m-tools-user')?.status).toBe('complete');

    expect(toolById.get('tc-running')?.status).toBe('approved');
    expect(toolById.get('tc-running')?.startedAt).toBeNull();
    expect(toolById.get('tc-running')?.completedAt).toBeNull();
    expect(toolById.get('tc-done')?.status).toBe('completed');
    expect(toolById.get('tc-done')?.result).toBe('done result');
    expect(toolById.get('tc-wait')?.status).toBe('pending_approval');
    expect(toolById.get('tc-pending')?.status).toBe('pending');
    expect(toolById.get('tc-approval')?.status).toBe('pending_approval');
  });

  it('resumes a paused run without re-executing finished tool calls and records honest errors', async () => {
    handle = openDatabase(':memory:');
    const db = handle.db;

    insertChat(db, {
      id: 'chat-resume',
      status: 'running',
      summary: 'older summary',
      summaryThroughMessageId: 'm-resume-user',
    });
    insertMessage(db, {
      id: 'm-resume-user',
      chatId: 'chat-resume',
      role: 'user',
      content: 'read both files',
      createdAt: 1000,
    });
    insertMessage(db, {
      id: 'm-resume-assistant',
      chatId: 'chat-resume',
      role: 'assistant',
      content: 'reading files',
      toolCallsJson: JSON.stringify([
        { id: 'call-done', name: 'read_file', arguments: { path: 'done.txt' } },
        { id: 'call-pending', name: 'read_file', arguments: { path: 'pending.txt' } },
      ]),
      createdAt: 1001,
    });
    insertMessage(db, {
      id: 'm-resume-tool-done',
      chatId: 'chat-resume',
      role: 'tool',
      content: 'already done',
      toolCallId: 'call-done',
      name: 'read_file',
      createdAt: 1002,
    });
    insertToolCall(db, {
      id: 'tc-resume-done',
      chatId: 'chat-resume',
      messageId: 'm-resume-assistant',
      toolCallId: 'call-done',
      name: 'read_file',
      status: 'completed',
      argumentsJson: JSON.stringify({ path: 'done.txt' }),
      result: 'already done',
      completedAt: 1002,
    });
    insertToolCall(db, {
      id: 'tc-resume-pending',
      chatId: 'chat-resume',
      messageId: 'm-resume-assistant',
      toolCallId: 'call-pending',
      name: 'read_file',
      status: 'running',
      argumentsJson: JSON.stringify({ path: 'pending.txt' }),
      startedAt: 1003,
    });
    const resumeBase = Date.now();
    insertRun(db, {
      id: 'run-resume',
      chatId: 'chat-resume',
      status: 'running',
      startedAt: resumeBase - 1000,
      segmentStartedAt: resumeBase - 500,
    });

    const execute = vi.fn().mockResolvedValue({
      result: 'fresh result',
      isError: false,
      exitCode: null,
    });
    const models = {
      resolveForChat: () => {
        throw new ApiError(400, 'NO_MODEL', 'Select a model before sending a message.');
      },
    } as unknown as ModelService;
    const agent = createRunner(db, {
      models,
      tools: { execute } as unknown as ToolExecutor,
    });

    agent.recoverInterruptedRuns();
    agent.resume('chat-resume');

    await waitFor(() => {
      const row = db
        .select()
        .from(chatsTable)
        .all()
        .find((chat) => chat.id === 'chat-resume');
      return row?.status === 'error';
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'read_file',
        rawArgs: { path: 'pending.txt' },
      }),
    );

    const chat = db
      .select()
      .from(chatsTable)
      .all()
      .find((row) => row.id === 'chat-resume');
    expect(chat?.status).toBe('error');
    expect(chat?.errorCode).toBe('NO_MODEL');
    expect(chat?.errorMessage).toBe('Select a model before sending a message.');
    expect(chat?.summary).toBe('older summary');
    expect(chat?.summaryThroughMessageId).toBe('m-resume-user');

    const run = db
      .select()
      .from(agentRunsTable)
      .all()
      .find((row) => row.id === 'run-resume');
    expect(run?.status).toBe('error');
    expect(run?.errorCode).toBe('NO_MODEL');
    expect(run?.errorMessage).toBe('Select a model before sending a message.');

    const toolCalls = db.select().from(toolCallsTable).all();
    const doneCall = toolCalls.find((row) => row.toolCallId === 'call-done');
    const pendingCall = toolCalls.find((row) => row.toolCallId === 'call-pending');
    expect(doneCall?.status).toBe('completed');
    expect(doneCall?.result).toBe('already done');
    expect(pendingCall?.status).toBe('completed');
    expect(pendingCall?.result).toBe('fresh result');

    const messages = db.select().from(messagesTable).all();
    const doneResults = messages.filter(
      (row) => row.role === 'tool' && row.toolCallId === 'call-done',
    );
    const pendingResults = messages.filter(
      (row) => row.role === 'tool' && row.toolCallId === 'call-pending',
    );
    expect(doneResults).toHaveLength(1);
    expect(doneResults[0]?.content).toBe('already done');
    expect(pendingResults).toHaveLength(1);
    expect(pendingResults[0]?.content).toBe('fresh result');
  });
});
