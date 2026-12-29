import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  createId,
  estimateTokens,
  parseJsonArray,
  permissionsFromSettings,
  type AgentMode,
  type ChatCompactResult,
  type ChatStatus,
  type CheckpointDto,
  type ModelWithProvider,
  type ProviderFinishReason,
  type ProviderMessage,
  type ProviderRuntimeConfig,
  type ProviderStreamRequest,
  type ProviderTool,
  type ToolCall,
  type UsageInfo,
} from '@rumecode/shared';
import {
  buildSummaryPrompt,
  checkAgentBudget,
  contextWindowWithReserve,
  detectRepeatedToolCalls,
  fitMessagesToContext,
  normalizeSummary,
} from '@rumecode/agent';
import {
  evaluateToolPermission,
  restrictPolicy,
} from '@rumecode/permissions';
import {
  ProviderError,
  normalizeProviderError,
  streamProvider,
} from '@rumecode/providers';
import {
  getToolDefinitionsForMode,
} from '@rumecode/tools';
import {
  agentRuns as agentRunsTable,
  chats as chatsTable,
  checkpoints as checkpointsTable,
  messages as messagesTable,
  toolCalls as toolCallsTable,
  usageRecords as usageTable,
  type RumeDatabase,
} from '@rumecode/database';
import {
  ApiError,
  badRequest,
  conflict,
  notFound,
} from '../lib/errors';
import type { ChatEventBus } from '../lib/event-bus';
import type { ModelService } from './models';
import type { ProjectService } from './projects';
import { getSettings } from './settings';
import type { ToolExecutor } from './tool-executor';
import { computeChatUsage } from './usage';
import {
  activeRunElapsedMs,
  buildProviderMessages,
  buildSystemContent,
  estimateProviderInputTokens,
  mapMessageRow,
  mapToolCallRow,
  nextMessageTimestamp,
  rowsAfterSummary,
  type MessageRow,
  type ProjectPromptContext,
  type ToolCallRow,
} from './agent-context';

const SUMMARY_KEEP_MESSAGES = 6;
const API_RESTART_ERROR_CODE = 'API_RESTARTED';
const API_RESTART_ERROR_MESSAGE =
  'The API server restarted while this run was in progress. Resume the run to continue.';

const PROJECT_REQUIRED_TOOLS = new Set([
  'list_directory',
  'read_file',
  'read_multiple_files',
  'create_file',
  'edit_file',
  'delete_file',
  'move_file',
  'copy_file',
  'create_directory',
  'search_files',
  'search_content',
  'apply_patch',
  'get_file_info',
  'execute_command',
  'get_command_output',
  'stop_command',
  'list_processes',
  'get_exit_code',
  'git_status',
  'git_diff',
  'git_log',
  'git_branch',
  'git_add',
  'git_commit',
  'git_show',
  'run_tests',
  'run_build',
  'run_linter',
  'get_diagnostics',
  'inspect_dependencies',
  'create_checkpoint',
  'restore_checkpoint',
  'read_documentation',
  'read_project_instructions',
]);

const FILE_MUTATING_TOOLS = new Set([
  'create_file',
  'edit_file',
  'delete_file',
  'move_file',
  'copy_file',
  'create_directory',
  'apply_patch',
]);

type ChatRow = typeof chatsTable.$inferSelect;
type RunRow = typeof agentRunsTable.$inferSelect;

interface Candidate {
  model: ModelWithProvider;
  runtime: ProviderRuntimeConfig;
  secrets: string[];
  isFallback: boolean;
}

interface AttemptSuccess {
  messageId: string;
  messageCreated: boolean;
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  usage: UsageInfo | null;
  finishReason: ProviderFinishReason;
  startedAt: number;
  firstOutputAt: number | null;
  completedAt: number;
}

interface AttemptFailureInfo {
  error: ProviderError;
  aborted: boolean;
  messageId: string;
  messageCreated: boolean;
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  usage: UsageInfo | null;
  startedAt: number;
  firstOutputAt: number | null;
  durationMs: number;
  inputEstimate: number;
}

class AttemptError extends Error {
  constructor(readonly failure: AttemptFailureInfo) {
    super(failure.error.message);
    this.name = 'AttemptError';
  }
}

type ToolPhaseOutcome =
  | 'none'
  | 'progressed'
  | 'waiting_approval'
  | 'paused'
  | 'failed'
  | 'aborted';

type ModelStepOutcome = 'progressed' | 'completed' | 'failed' | 'aborted';

function clientProviderCode(code: string): string {
  const map: Record<string, string> = {
    auth: 'PROVIDER_AUTH',
    rate_limit: 'PROVIDER_RATE_LIMIT',
    insufficient_credits: 'PROVIDER_INSUFFICIENT_CREDITS',
    model_not_found: 'PROVIDER_MODEL_NOT_FOUND',
    bad_request: 'PROVIDER_BAD_REQUEST',
    server: 'PROVIDER_SERVER',
    network: 'PROVIDER_UNREACHABLE',
    timeout: 'PROVIDER_TIMEOUT',
    aborted: 'REQUEST_ABORTED',
    invalid_response: 'PROVIDER_INVALID_RESPONSE',
    unsupported: 'PROVIDER_UNSUPPORTED',
    unknown: 'PROVIDER_ERROR',
  };
  return map[code] ?? 'PROVIDER_ERROR';
}

function redactWithSecrets(text: string, secrets: string[]): string {
  let output = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    output = output.split(secret).join('••••••••');
  }
  return output
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, 'Bearer ••••••••')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-••••••••')
    .replace(/\bok_live_[A-Za-z0-9_-]{8,}\b/g, 'ok_live_••••••••')
    .slice(0, 4000);
}

function normalizeToolCalls(calls: ToolCall[]): ToolCall[] {
  const seen = new Set<string>();
  return calls.map((call) => {
    let id = call.id || createId('call');
    if (seen.has(id)) id = createId('call');
    seen.add(id);
    return {
      id,
      name: call.name || 'unknown_tool',
      arguments: call.arguments ?? {},
    };
  });
}

function parseJsonSafe(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function latestToolCallIds(rows: ToolCallRow[]): ToolCallRow[] {
  return [...rows].sort((left, right) => left.createdAt - right.createdAt);
}

export class AgentRunner {
  private readonly activeRuns = new Map<string, AbortController>();
  private readonly compactingChats = new Set<string>();

  constructor(
    private readonly db: RumeDatabase,
    private readonly models: ModelService,
    private readonly projects: ProjectService,
    private readonly tools: ToolExecutor,
    private readonly events: ChatEventBus,
  ) {}

  isActive(chatId: string): boolean {
    return this.activeRuns.has(chatId);
  }

  private getChat(chatId: string): ChatRow {
    const row = this.db.select().from(chatsTable).where(eq(chatsTable.id, chatId)).get();
    if (!row) throw notFound('CHAT_NOT_FOUND', 'Chat was not found.');
    return row;
  }

  private getRun(runId: string): RunRow {
    const row = this.db.select().from(agentRunsTable).where(eq(agentRunsTable.id, runId)).get();
    if (!row) throw notFound('RUN_NOT_FOUND', 'Agent run was not found.');
    return row;
  }

  private latestRun(chatId: string): RunRow | null {
    return (
      this.db
        .select()
        .from(agentRunsTable)
        .where(eq(agentRunsTable.chatId, chatId))
        .orderBy(desc(agentRunsTable.startedAt))
        .limit(1)
        .get() ?? null
    );
  }

  private allMessages(chatId: string): MessageRow[] {
    return this.db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.chatId, chatId))
      .orderBy(asc(messagesTable.createdAt))
      .all();
  }

  private setChatStatus(
    chatId: string,
    status: ChatStatus,
    options: { errorCode?: string | null; errorMessage?: string | null; runId?: string | null } = {},
  ): void {
    this.db
      .update(chatsTable)
      .set({
        status,
        errorCode: options.errorCode ?? null,
        errorMessage: options.errorMessage ?? null,
        updatedAt: Date.now(),
      })
      .where(eq(chatsTable.id, chatId))
      .run();
    this.events.publish(chatId, {
      type: 'chat.status',
      status,
      errorCode: options.errorCode ?? null,
      errorMessage: options.errorMessage ?? null,
      runId: options.runId ?? null,
    });
  }

  private updateRun(runId: string, patch: Partial<typeof agentRunsTable.$inferInsert>): void {
    this.db.update(agentRunsTable).set(patch).where(eq(agentRunsTable.id, runId)).run();
  }

  createRun(chatId: string): string {
    this.getChat(chatId);
    const runId = createId('run');
    const previousRun = this.latestRun(chatId);
    const now = Math.max(Date.now(), (previousRun?.startedAt ?? 0) + 1);
    this.db
      .insert(agentRunsTable)
      .values({
        id: runId,
        chatId,
        status: 'queued',
        steps: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        consecutiveErrors: 0,
        activeMs: 0,
        startedAt: now,
        segmentStartedAt: null,
        finishedAt: null,
        errorCode: null,
        errorMessage: null,
      })
      .run();
    this.setChatStatus(chatId, 'queued', { runId });
    return runId;
  }

  start(chatId: string): void {
    if (this.activeRuns.has(chatId)) return;
    const run = this.latestRun(chatId);
    if (!run) return;
    if (run.status === 'completed' || run.status === 'cancelled') return;
    const controller = new AbortController();
    this.activeRuns.set(chatId, controller);
    void this.runLoop(chatId, run.id, controller)
      .catch((error) => this.handleUnexpectedFailure(chatId, run.id, controller, error))
      .finally(() => {
        if (this.activeRuns.get(chatId) === controller) this.activeRuns.delete(chatId);
      });
  }

  stop(chatId: string): void {
    const controller = this.activeRuns.get(chatId);
    if (controller) {
      controller.abort();
      return;
    }
    const run = this.latestRun(chatId);
    if (run && (run.status === 'queued' || run.status === 'running')) {
      this.pauseRun(chatId, run.id, null, null);
    }
  }

  resume(chatId: string): void {
    if (this.activeRuns.has(chatId)) {
      throw conflict('CHAT_BUSY', 'The agent is already running in this chat.');
    }
    const run = this.latestRun(chatId);
    if (!run) {
      this.createRun(chatId);
      this.start(chatId);
      return;
    }
    if (run.status === 'awaiting_approval') {
      const pending = this.db
        .select({ id: toolCallsTable.id })
        .from(toolCallsTable)
        .where(
          and(
            eq(toolCallsTable.chatId, chatId),
            eq(toolCallsTable.status, 'pending_approval'),
          ),
        )
        .all();
      if (pending.length > 0) {
        throw conflict('APPROVAL_PENDING', 'Approve or deny the pending tool calls before resuming.');
      }
      this.start(chatId);
      return;
    }
    if (run.status === 'paused' || run.status === 'queued') {
      this.start(chatId);
      return;
    }
    this.createRun(chatId);
    this.start(chatId);
  }

  private pendingApprovalCount(chatId: string): number {
    return this.db
      .select({ id: toolCallsTable.id })
      .from(toolCallsTable)
      .where(
        and(
          eq(toolCallsTable.chatId, chatId),
          eq(toolCallsTable.status, 'pending_approval'),
        ),
      )
      .all().length;
  }

  approveToolCall(
    chatId: string,
    toolCallId: string,
    decision: 'approve' | 'deny',
  ): ReturnType<typeof mapToolCallRow> {
    const row = this.db
      .select()
      .from(toolCallsTable)
      .where(
        and(
          eq(toolCallsTable.chatId, chatId),
          eq(toolCallsTable.toolCallId, toolCallId),
        ),
      )
      .get();
    if (!row) throw notFound('TOOL_CALL_NOT_FOUND', 'Tool call was not found.');
    if (row.status !== 'pending_approval') {
      throw conflict('TOOL_CALL_NOT_PENDING', 'This tool call is no longer waiting for approval.');
    }
    const now = Date.now();
    this.db
      .update(toolCallsTable)
      .set({
        status: decision === 'approve' ? 'approved' : 'denied',
        error: null,
        completedAt: decision === 'approve' ? null : now,
      })
      .where(eq(toolCallsTable.id, row.id))
      .run();
    const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
    const dto = mapToolCallRow(updated);
    this.events.publish(chatId, { type: 'tool.updated', toolCall: dto });
    if (this.pendingApprovalCount(chatId) === 0) {
      this.start(chatId);
    }
    return dto;
  }

  approveAllPending(chatId: string, decision: 'approve' | 'deny'): number {
    const rows = this.db
      .select()
      .from(toolCallsTable)
      .where(
        and(
          eq(toolCallsTable.chatId, chatId),
          eq(toolCallsTable.status, 'pending_approval'),
        ),
      )
      .all();
    if (rows.length === 0) return 0;
    const now = Date.now();
    this.db.transaction((tx) => {
      for (const row of rows) {
        tx.update(toolCallsTable)
          .set({
            status: decision === 'approve' ? 'approved' : 'denied',
            error: null,
            completedAt: decision === 'approve' ? null : now,
          })
          .where(eq(toolCallsTable.id, row.id))
          .run();
      }
    });
    for (const row of rows) {
      const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get();
      if (updated) this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(updated) });
    }
    if (this.pendingApprovalCount(chatId) === 0) this.start(chatId);
    return rows.length;
  }

  recoverInterruptedRuns(): void {
    const now = Date.now();
    const orphanedRuns = this.db
      .select()
      .from(agentRunsTable)
      .where(inArray(agentRunsTable.status, ['running', 'queued']))
      .orderBy(asc(agentRunsTable.startedAt), asc(agentRunsTable.id))
      .all();
    const affectedChatIds = new Set<string>();
    for (const run of orphanedRuns) {
      const active = activeRunElapsedMs(run, now);
      this.updateRun(run.id, {
        status: 'paused',
        activeMs: active,
        segmentStartedAt: null,
        finishedAt: null,
        errorCode: API_RESTART_ERROR_CODE,
        errorMessage: API_RESTART_ERROR_MESSAGE,
      });
      affectedChatIds.add(run.chatId);
    }
    const staleChats = this.db
      .select({ id: chatsTable.id })
      .from(chatsTable)
      .where(inArray(chatsTable.status, ['running', 'queued']))
      .all();
    for (const chat of staleChats) {
      affectedChatIds.add(chat.id);
    }
    if (affectedChatIds.size === 0) return;
    const chatIds = [...affectedChatIds];
    this.db
      .update(chatsTable)
      .set({
        status: 'paused',
        errorCode: API_RESTART_ERROR_CODE,
        errorMessage: API_RESTART_ERROR_MESSAGE,
        updatedAt: now,
      })
      .where(inArray(chatsTable.id, chatIds))
      .run();
    this.db
      .update(messagesTable)
      .set({
        status: 'error',
        errorCode: API_RESTART_ERROR_CODE,
        errorMessage: API_RESTART_ERROR_MESSAGE,
      })
      .where(
        and(
          inArray(messagesTable.chatId, chatIds),
          eq(messagesTable.role, 'assistant'),
          eq(messagesTable.status, 'streaming'),
        ),
      )
      .run();
    this.db
      .update(toolCallsTable)
      .set({ status: 'approved', startedAt: null, completedAt: null })
      .where(
        and(
          inArray(toolCallsTable.chatId, chatIds),
          eq(toolCallsTable.status, 'running'),
        ),
      )
      .run();
  }

  private handleUnexpectedFailure(
    chatId: string,
    runId: string,
    controller: AbortController,
    error: unknown,
  ): void {
    const message = error instanceof Error ? error.message : 'The agent run failed unexpectedly.';
    if (controller.signal.aborted) {
      this.pauseRun(chatId, runId, null, null);
    } else {
      this.failRun(chatId, runId, 'AGENT_ERROR', message.slice(0, 4000));
    }
  }

  private chatCostLimitMessage(chatId: string): string | null {
    const chat = this.getChat(chatId);
    if (chat.maxCostUsd === null) return null;
    const usage = computeChatUsage(this.db, chatId);
    if (usage.costUsd < chat.maxCostUsd) return null;
    return `Reached the chat cost limit of $${chat.maxCostUsd.toFixed(4)} (chat usage: $${usage.costUsd.toFixed(4)}).`;
  }

  private async runLoop(
    chatId: string,
    runId: string,
    controller: AbortController,
  ): Promise<void> {
    const run = this.getRun(runId);
    if (run.status === 'completed' || run.status === 'cancelled') return;
    this.updateRun(runId, {
      status: 'running',
      segmentStartedAt: Date.now(),
      errorCode: null,
      errorMessage: null,
      finishedAt: null,
    });
    this.setChatStatus(chatId, 'running', { runId });

    while (true) {
      if (controller.signal.aborted) {
        this.pauseRun(chatId, runId, null, null);
        return;
      }

      const toolOutcome = await this.processPendingTools(chatId, runId, controller);
      if (
        toolOutcome === 'waiting_approval' ||
        toolOutcome === 'paused' ||
        toolOutcome === 'failed' ||
        toolOutcome === 'aborted'
      ) {
        return;
      }

      if (controller.signal.aborted) {
        this.pauseRun(chatId, runId, null, null);
        return;
      }

      const chatCostLimit = this.chatCostLimitMessage(chatId);
      if (chatCostLimit) {
        this.failRun(chatId, runId, 'COST_LIMIT', chatCostLimit);
        return;
      }

      const refreshedRun = this.getRun(runId);
      const settingsAgain = getSettings(this.db);
      const afterToolsCheck = checkAgentBudget(
        {
          steps: refreshedRun.steps,
          activeMs: activeRunElapsedMs(refreshedRun),
          inputTokens: refreshedRun.inputTokens,
          outputTokens: refreshedRun.outputTokens,
          costUsd: refreshedRun.costUsd,
          consecutiveErrors: refreshedRun.consecutiveErrors,
        },
        {
          maxSteps: settingsAgain.maxSteps,
          maxRuntimeMs: settingsAgain.maxRuntimeMs,
          maxTokenBudget: settingsAgain.maxTokenBudget,
          maxCostUsd: settingsAgain.maxCostUsd,
          maxConsecutiveErrors: settingsAgain.maxConsecutiveErrors,
          loopDetectionThreshold: settingsAgain.loopDetectionThreshold,
        },
      );
      if (afterToolsCheck.exceeded && afterToolsCheck.code && afterToolsCheck.message) {
        this.failRun(chatId, runId, afterToolsCheck.code, afterToolsCheck.message);
        return;
      }

      const modelOutcome = await this.performModelStep(chatId, runId, controller);
      if (modelOutcome === 'progressed') continue;
      if (modelOutcome === 'aborted') {
        this.pauseRun(chatId, runId, null, null);
      }
      return;
    }
  }

  private async loadProjectPromptContext(projectId: string | null): Promise<ProjectPromptContext> {
    if (!projectId) {
      return { project: null, agentsInstructions: null, instructionsFile: null };
    }
    const context = await this.projects.getContext(projectId);
    return {
      project: {
        name: context.project.name,
        description: context.project.description,
        customInstructions: context.project.customInstructions,
      },
      agentsInstructions: context.agentsInstructions,
      instructionsFile: context.instructionsFile,
    };
  }

  private buildManualSummaryTranscript(rows: MessageRow[], contextWindow: number): string {
    const maxChars = Math.min(48_000, Math.max(6000, Math.floor(contextWindow * 1.5)));
    const parts: string[] = [];
    let total = 0;
    for (const row of rows) {
      let line = '';
      if (row.role === 'user') {
        line = `USER:\n${row.content}`;
      } else if (row.role === 'assistant') {
        const calls = parseJsonArray<ToolCall>(row.toolCallsJson)
          .map((call) => `${call.name}(${JSON.stringify(call.arguments ?? {})})`)
          .join(', ');
        line = `ASSISTANT:\n${row.content}${calls ? `\nTool calls: ${calls}` : ''}`;
      } else if (row.role === 'tool') {
        line = `TOOL ${row.name ?? ''}:\n${row.content}`;
      }
      if (!line) continue;
      if (line.length > 3000) line = `${line.slice(0, 3000)}\n… [truncated]`;
      if (total + line.length > maxChars) break;
      parts.push(line);
      total += line.length;
    }
    return parts.join('\n\n');
  }

  async compactChat(chatId: string): Promise<ChatCompactResult> {
    const chat = this.getChat(chatId);
    if (this.activeRuns.has(chatId) || chat.status === 'queued' || chat.status === 'running') {
      throw conflict('CHAT_COMPACT_BUSY', 'Stop the agent before compacting this conversation.');
    }
    if (chat.status === 'awaiting_approval') {
      throw conflict(
        'CHAT_COMPACT_APPROVAL_PENDING',
        'Approve or deny the pending tool calls before compacting this conversation.',
      );
    }
    if (chat.status === 'paused') {
      throw conflict(
        'CHAT_COMPACT_PAUSED',
        'Resume or finish the paused run before compacting this conversation.',
      );
    }
    if (this.compactingChats.has(chatId)) {
      throw conflict('CHAT_COMPACT_BUSY', 'This conversation is already being compacted.');
    }
    const pendingTools = this.db
      .select({ id: toolCallsTable.id, status: toolCallsTable.status })
      .from(toolCallsTable)
      .where(eq(toolCallsTable.chatId, chatId))
      .all()
      .filter((row) => ['pending', 'pending_approval', 'approved', 'running'].includes(row.status));
    if (pendingTools.length > 0) {
      throw conflict(
        'CHAT_COMPACT_APPROVAL_PENDING',
        'Finish the pending tool calls before compacting this conversation.',
      );
    }

    const project = chat.projectId ? this.projects.get(chat.projectId) : null;
    const settings = getSettings(this.db);
    const resolved = this.models.resolveForChat(chat.modelId, project?.defaultModelId ?? null);
    const rows = rowsAfterSummary(this.allMessages(chatId), chat.summaryThroughMessageId);
    const transcript = this.buildManualSummaryTranscript(rows, resolved.model.contextWindow);
    if (rows.length === 0 || !transcript) {
      throw badRequest('CHAT_COMPACT_EMPTY', 'There are no messages to compact.');
    }

    const candidate: Candidate = {
      model: resolved.model,
      runtime: resolved.runtime,
      secrets: resolved.secrets,
      isFallback: false,
    };
    const summaryMessages: ProviderMessage[] = [
      { role: 'system', content: buildSummaryPrompt(chat.summary) },
      { role: 'user', content: transcript },
    ];
    const request: ProviderStreamRequest = {
      model: candidate.model.modelId,
      messages: summaryMessages,
      temperature: 0.2,
      topP: 1,
      maxOutputTokens: Math.min(2048, candidate.model.maxOutputTokens),
      reasoningEffort: null,
      stream: false,
      timeoutMs: candidate.model.timeoutMs,
    };

    this.compactingChats.add(chatId);
    try {
      const startedAt = Date.now();
      let firstTokenAt: number | null = null;
      let text = '';
      let usage: UsageInfo | null = null;
      try {
        for await (const event of streamProvider(candidate.runtime, request, {
          maxRetries: candidate.model.maxRetries,
          autoRetry: settings.autoRetry,
        })) {
          if (event.type === 'text') {
            if (firstTokenAt === null) firstTokenAt = Date.now();
            text += event.delta;
          } else if (event.type === 'usage') {
            usage = event.usage;
          }
        }
      } catch (error) {
        const providerError =
          error instanceof ProviderError
            ? error
            : normalizeProviderError(error, 'Summary request');
        const code = clientProviderCode(providerError.code);
        const message = redactWithSecrets(providerError.message, candidate.secrets);
        throw new ApiError(502, code, message);
      }
      const summary = normalizeSummary(text);
      if (!summary) {
        throw new ApiError(502, 'SUMMARY_EMPTY', 'The provider returned an empty summary.');
      }
      const completedAt = Date.now();
      const inputTokens =
        usage?.inputTokens ?? estimateProviderInputTokens(summaryMessages, '');
      const outputTokens = usage?.outputTokens ?? estimateTokens(summary);
      const estimated = !usage;
      const costUsd = this.costFor(candidate.model, inputTokens, outputTokens);
      this.insertUsageRecord({
        chatId,
        projectId: chat.projectId,
        agentRunId: null,
        candidate,
        inputTokens,
        outputTokens,
        cachedTokens: usage?.cachedTokens ?? 0,
        costUsd,
        estimated,
        durationMs: completedAt - startedAt,
        ttftMs: firstTokenAt !== null ? firstTokenAt - startedAt : null,
        generationMs: firstTokenAt !== null ? completedAt - firstTokenAt : null,
        tokensPerSec:
          firstTokenAt !== null && completedAt > firstTokenAt
            ? outputTokens / ((completedAt - firstTokenAt) / 1000)
            : null,
        status: 'success',
        errorCode: null,
        createdAt: completedAt,
      });
      const summaryThroughMessageId = rows[rows.length - 1]!.id;
      this.db
        .update(chatsTable)
        .set({ summary, summaryThroughMessageId, updatedAt: completedAt })
        .where(eq(chatsTable.id, chatId))
        .run();
      const result: ChatCompactResult = {
        summary,
        summaryThroughMessageId,
        compactedMessages: rows.length,
        updatedAt: completedAt,
      };
      this.events.publish(chatId, {
        type: 'chat.compacted',
        summary,
        summaryThroughMessageId,
        compactedMessages: rows.length,
        updatedAt: completedAt,
      });
      return result;
    } finally {
      this.compactingChats.delete(chatId);
    }
  }

  private async summarizeOlderMessages(input: {
    chat: ChatRow;
    olderRows: MessageRow[];
    remainingRows: MessageRow[];
    candidate: Candidate;
    runId: string;
    controller: AbortController;
    settings: ReturnType<typeof getSettings>;
  }): Promise<{ summary: string; throughMessageId: string } | null> {
    if (input.olderRows.length < 2) return null;
    const maxChars = Math.min(
      48_000,
      Math.max(6000, Math.floor(input.candidate.model.contextWindow * 1.5)),
    );
    const transcriptParts: string[] = [];
    let total = 0;
    for (const row of input.olderRows) {
      let line = '';
      if (row.role === 'user') {
        line = `USER:\n${row.content}`;
      } else if (row.role === 'assistant') {
        const calls = parseJsonArray<ToolCall>(row.toolCallsJson)
          .map((call) => `${call.name}(${JSON.stringify(call.arguments ?? {})})`)
          .join(', ');
        line = `ASSISTANT:\n${row.content}${calls ? `\nTool calls: ${calls}` : ''}`;
      } else if (row.role === 'tool') {
        line = `TOOL ${row.name ?? ''}:\n${row.content}`;
      }
      if (!line) continue;
      if (line.length > 3000) line = `${line.slice(0, 3000)}\n… [truncated]`;
      if (total + line.length > maxChars) break;
      transcriptParts.push(line);
      total += line.length;
    }
    if (transcriptParts.length === 0) return null;

    const messages: ProviderMessage[] = [
      { role: 'system', content: buildSummaryPrompt(input.chat.summary) },
      { role: 'user', content: transcriptParts.join('\n\n') },
    ];
    const maxOutputTokens = Math.min(2048, input.candidate.model.maxOutputTokens);
    const request: ProviderStreamRequest = {
      model: input.candidate.model.modelId,
      messages,
      temperature: 0.2,
      topP: 1,
      maxOutputTokens,
      reasoningEffort: null,
      stream: false,
      timeoutMs: input.candidate.model.timeoutMs,
      signal: input.controller.signal,
    };
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;
    let text = '';
    let usage: UsageInfo | null = null;
    try {
      for await (const event of streamProvider(input.candidate.runtime, request, {
        maxRetries: input.candidate.model.maxRetries,
        autoRetry: input.settings.autoRetry,
      })) {
        if (event.type === 'text') {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          text += event.delta;
        } else if (event.type === 'usage') {
          usage = event.usage;
        }
      }
    } catch {
      return null;
    }
    const summary = normalizeSummary(text);
    if (!summary) return null;
    const completedAt = Date.now();
    const inputTokens =
      usage?.inputTokens ??
      estimateProviderInputTokens(messages, '');
    const outputTokens = usage?.outputTokens ?? estimateTokens(summary);
    const estimated = !usage;
    const costUsd = this.costFor(input.candidate.model, inputTokens, outputTokens);
    this.insertUsageRecord({
      chatId: input.chat.id,
      projectId: input.chat.projectId,
      agentRunId: input.runId,
      candidate: input.candidate,
      inputTokens,
      outputTokens,
      cachedTokens: usage?.cachedTokens ?? 0,
      costUsd,
      estimated,
      durationMs: completedAt - startedAt,
      ttftMs: firstTokenAt !== null ? firstTokenAt - startedAt : null,
      generationMs: firstTokenAt !== null ? completedAt - firstTokenAt : null,
      tokensPerSec:
        firstTokenAt !== null && completedAt > firstTokenAt
          ? outputTokens / ((completedAt - firstTokenAt) / 1000)
          : null,
      status: 'success',
      errorCode: null,
      createdAt: completedAt,
    });
    const run = this.getRun(input.runId);
    this.updateRun(input.runId, {
      inputTokens: run.inputTokens + inputTokens,
      outputTokens: run.outputTokens + outputTokens,
      costUsd: run.costUsd + costUsd,
    });
    const throughMessageId = input.olderRows[input.olderRows.length - 1]!.id;
    this.db
      .update(chatsTable)
      .set({ summary, summaryThroughMessageId: throughMessageId, updatedAt: completedAt })
      .where(eq(chatsTable.id, input.chat.id))
      .run();
    return { summary, throughMessageId };
  }

  private async performModelStep(
    chatId: string,
    runId: string,
    controller: AbortController,
  ): Promise<ModelStepOutcome> {
    const chat = this.getChat(chatId);
    const settings = getSettings(this.db);
    const project = chat.projectId ? this.projects.get(chat.projectId) : null;
    let resolved: ReturnType<ModelService['resolveForChat']>;
    try {
      resolved = this.models.resolveForChat(chat.modelId, project?.defaultModelId ?? null);
    } catch (error) {
      if (error instanceof ApiError) {
        this.failRun(chat.id, runId, error.code, error.message);
        return 'failed';
      }
      throw error;
    }
    const mode = chat.mode as AgentMode;
    const projectContext = await this.loadProjectPromptContext(chat.projectId);
    let currentChat = chat;
    let activeRows = rowsAfterSummary(this.allMessages(chatId), chat.summaryThroughMessageId);

    const primary: Candidate = {
      model: resolved.model,
      runtime: resolved.runtime,
      secrets: resolved.secrets,
      isFallback: false,
    };
    const candidates: Candidate[] = [primary];
    if (resolved.fallback) {
      candidates.push({
        model: resolved.fallback.model,
        runtime: resolved.fallback.runtime,
        secrets: resolved.fallback.secrets,
        isFallback: true,
      });
    }

    let system = buildSystemContent({
      chat: currentChat,
      projectContext,
      settings,
      mode,
    });
    const primaryRawMessages = buildProviderMessages({
      rows: activeRows,
      modelVision: primary.model.vision,
    });
    const primaryLimit = contextWindowWithReserve(
      primary.model.contextWindow,
      primary.model.maxOutputTokens,
    );
    const previewFit = fitMessagesToContext({
      messages: [{ role: 'system', content: system }, ...primaryRawMessages],
      maxInputTokens: primaryLimit,
    });
    if (settings.autoSummarize && previewFit.trimmedGroups > 0) {
      let keepStart = Math.max(0, activeRows.length - SUMMARY_KEEP_MESSAGES);
      while (keepStart > 0 && activeRows[keepStart]?.role === 'tool') keepStart -= 1;
      const olderRows = activeRows.slice(0, keepStart);
      const remainingRows = activeRows.slice(keepStart);
      if (olderRows.length >= 2) {
        const summaryResult = await this.summarizeOlderMessages({
          chat: currentChat,
          olderRows,
          remainingRows,
          candidate: primary,
          runId,
          controller,
          settings,
        });
        if (summaryResult) {
          currentChat = {
            ...currentChat,
            summary: summaryResult.summary,
            summaryThroughMessageId: summaryResult.throughMessageId,
          };
          activeRows = remainingRows;
        }
      }
    }

    system = buildSystemContent({
      chat: currentChat,
      projectContext,
      settings,
      mode,
    });

    const definitions = getToolDefinitionsForMode(mode).filter(
      (definition) =>
        Boolean(chat.projectId) || !PROJECT_REQUIRED_TOOLS.has(definition.name),
    );
    const providerTools: ProviderTool[] = definitions.map((definition) => ({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
    }));

    for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
      const candidate = candidates[candidateIndex]!;
      if (controller.signal.aborted) return 'aborted';
      const rawMessages = buildProviderMessages({
        rows: activeRows,
        modelVision: candidate.model.vision,
      });
      const maxInputTokens = contextWindowWithReserve(
        candidate.model.contextWindow,
        candidate.model.maxOutputTokens,
      );
      const fit = fitMessagesToContext({
        messages: [{ role: 'system', content: system }, ...rawMessages],
        maxInputTokens,
      });
      let messages = fit.messages;
      if (fit.trimmedGroups > 0 && messages[0]?.role === 'system') {
        const systemText =
          typeof messages[0].content === 'string' ? messages[0].content : '';
        messages = [
          {
            role: 'system',
            content: `${systemText}\n\n[Note: ${fit.trimmedGroups} older conversation group(s) were omitted to fit the model context window.]`,
          },
          ...messages.slice(1),
        ];
      }
      const tools =
        candidate.model.toolCalling && providerTools.length > 0
          ? providerTools
          : undefined;
      const inputEstimate = estimateProviderInputTokens(
        messages,
        JSON.stringify(tools ?? []),
      );
      try {
        const success = await this.streamAttempt({
          chatId,
          runId,
          candidate,
          messages,
          tools,
          inputEstimate,
          controller,
        });
        return await this.finalizeSuccessfulAttempt({
          chatId,
          runId,
          candidate,
          success,
          inputEstimate,
          toolsJson: JSON.stringify(tools ?? []),
        });
      } catch (error) {
        if (!(error instanceof AttemptError)) throw error;
        const failure = error.failure;
        await this.recordFailedAttempt({
          chatId,
          runId,
          projectId: chat.projectId,
          candidate,
          failure,
        });
        if (failure.aborted || controller.signal.aborted) return 'aborted';
        const canFallback = !failure.messageCreated && candidateIndex + 1 < candidates.length;
        if (canFallback) continue;
        const clientCode = clientProviderCode(failure.error.code);
        const message = redactWithSecrets(failure.error.message, candidate.secrets);
        this.failRun(chatId, runId, clientCode, message);
        return 'failed';
      }
    }
    this.failRun(chatId, runId, 'PROVIDER_ERROR', 'No provider attempt succeeded.');
    return 'failed';
  }

  private async streamAttempt(input: {
    chatId: string;
    runId: string;
    candidate: Candidate;
    messages: ProviderMessage[];
    tools: ProviderTool[] | undefined;
    inputEstimate: number;
    controller: AbortController;
  }): Promise<AttemptSuccess> {
    const messageId = createId('msg');
    let messageCreated = false;
    let content = '';
    let reasoning = '';
    let toolCalls: ToolCall[] = [];
    let usage: UsageInfo | null = null;
    let finishReason: ProviderFinishReason = 'unknown';
    let firstOutputAt: number | null = null;
    let lastPersist = 0;
    const startedAt = Date.now();
    const chatId = input.chatId;
    const candidate = input.candidate;

    const ensureMessageRow = (): void => {
      if (messageCreated) return;
      const createdAt = nextMessageTimestamp(this.db, chatId);
      this.db
        .insert(messagesTable)
        .values({
          id: messageId,
          chatId,
          role: 'assistant',
          content: '',
          reasoning: null,
          toolCallsJson: null,
          toolCallId: null,
          name: null,
          status: 'streaming',
          modelDbId: candidate.model.id,
          providerName: candidate.model.provider.name,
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
          createdAt,
        })
        .run();
      messageCreated = true;
      const row = this.db.select().from(messagesTable).where(eq(messagesTable.id, messageId)).get();
      if (row) this.events.publish(chatId, { type: 'message.created', message: mapMessageRow(row) });
    };

    const persistPartial = (force: boolean): void => {
      if (!messageCreated) return;
      const now = Date.now();
      if (!force && now - lastPersist < 500) return;
      lastPersist = now;
      this.db
        .update(messagesTable)
        .set({ content, reasoning: reasoning || null })
        .where(eq(messagesTable.id, messageId))
        .run();
    };

    const request: ProviderStreamRequest = {
      model: candidate.model.modelId,
      messages: input.messages,
      tools: candidate.model.toolCalling ? input.tools : undefined,
      temperature: candidate.model.temperature,
      maxOutputTokens: candidate.model.maxOutputTokens,
      topP: candidate.model.topP,
      reasoningEffort: candidate.model.reasoningEffort,
      stream: candidate.model.streaming,
      timeoutMs: candidate.model.timeoutMs,
      signal: input.controller.signal,
    };

    try {
      for await (const event of streamProvider(candidate.runtime, request, {
        maxRetries: candidate.model.maxRetries,
        autoRetry: getSettings(this.db).autoRetry,
      })) {
        if (input.controller.signal.aborted) {
          throw new ProviderError({
            message: 'The provider request was stopped.',
            code: 'aborted',
          });
        }
        if (event.type === 'text') {
          if (firstOutputAt === null) firstOutputAt = Date.now();
          ensureMessageRow();
          content += event.delta;
          this.events.publish(chatId, {
            type: 'message.delta',
            messageId,
            delta: event.delta,
          });
          persistPartial(false);
        } else if (event.type === 'reasoning') {
          if (firstOutputAt === null) firstOutputAt = Date.now();
          ensureMessageRow();
          reasoning += event.delta;
          this.events.publish(chatId, {
            type: 'message.reasoning_delta',
            messageId,
            delta: event.delta,
          });
          persistPartial(false);
        } else if (event.type === 'tool_calls') {
          if (firstOutputAt === null) firstOutputAt = Date.now();
          ensureMessageRow();
          toolCalls = normalizeToolCalls(event.calls);
        } else if (event.type === 'usage') {
          usage = event.usage;
        } else if (event.type === 'finish') {
          finishReason = event.reason;
        }
      }
      if (input.controller.signal.aborted) {
        throw new ProviderError({
          message: 'The provider request was stopped.',
          code: 'aborted',
        });
      }
      if (
        !content &&
        !reasoning &&
        toolCalls.length === 0 &&
        finishReason !== 'content_filter'
      ) {
        throw new ProviderError({
          message: 'The provider returned an empty response.',
          code: 'invalid_response',
        });
      }
      if (!messageCreated) ensureMessageRow();
      persistPartial(true);
      return {
        messageId,
        messageCreated,
        content,
        reasoning,
        toolCalls,
        usage,
        finishReason,
        startedAt,
        firstOutputAt,
        completedAt: Date.now(),
      };
    } catch (error) {
      const normalized =
        error instanceof ProviderError
          ? error
          : normalizeProviderError(error, 'Provider request');
      const providerError = input.controller.signal.aborted
        ? new ProviderError({
            message: 'The provider request was stopped.',
            code: 'aborted',
            cause: error,
          })
        : normalized;
      throw new AttemptError({
        error: providerError,
        aborted: providerError.code === 'aborted',
        messageId,
        messageCreated,
        content,
        reasoning,
        toolCalls,
        usage,
        startedAt,
        firstOutputAt,
        durationMs: Date.now() - startedAt,
        inputEstimate: input.inputEstimate,
      });
    }
  }

  private costFor(model: ModelWithProvider, inputTokens: number, outputTokens: number): number {
    const inputCost =
      (Math.max(0, inputTokens) * Math.max(0, model.inputPricePerMillion)) / 1_000_000;
    const outputCost =
      (Math.max(0, outputTokens) * Math.max(0, model.outputPricePerMillion)) / 1_000_000;
    return inputCost + outputCost;
  }

  private insertUsageRecord(input: {
    chatId: string;
    projectId: string | null;
    agentRunId: string | null;
    candidate: Candidate;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    costUsd: number;
    estimated: boolean;
    durationMs: number;
    ttftMs: number | null;
    generationMs: number | null;
    tokensPerSec: number | null;
    status: string;
    errorCode: string | null;
    createdAt: number;
  }): void {
    this.db
      .insert(usageTable)
      .values({
        id: createId('usage'),
        chatId: input.chatId,
        projectId: input.projectId,
        agentRunId: input.agentRunId,
        providerId: input.candidate.model.providerId,
        modelDbId: input.candidate.model.id,
        providerName: input.candidate.model.provider.name,
        modelName: input.candidate.model.modelId,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cachedTokens: input.cachedTokens,
        costUsd: input.costUsd,
        estimated: input.estimated,
        durationMs: input.durationMs,
        ttftMs: input.ttftMs,
        generationMs: input.generationMs,
        tokensPerSec: input.tokensPerSec,
        status: input.status,
        errorCode: input.errorCode,
        createdAt: input.createdAt,
      })
      .run();
  }

  private publishRunUsage(
    chatId: string,
    input: {
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      costUsd: number;
      estimated: boolean;
      durationMs: number;
      ttftMs: number | null;
      tokensPerSec: number | null;
    },
  ): void {
    this.events.publish(chatId, {
      type: 'run.usage',
      usage: {
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cachedTokens: input.cachedTokens,
        costUsd: input.costUsd,
        estimated: input.estimated,
        durationMs: input.durationMs,
        ttftMs: input.ttftMs,
        tokensPerSec: input.tokensPerSec,
      },
    });
  }

  private async finalizeSuccessfulAttempt(input: {
    chatId: string;
    runId: string;
    candidate: Candidate;
    success: AttemptSuccess;
    inputEstimate: number;
    toolsJson: string;
  }): Promise<ModelStepOutcome> {
    const { success, candidate, chatId, runId } = input;
    const completedAt = success.completedAt;
    const actualUsage = success.usage;
    const outputEstimate = estimateTokens(
      success.content +
        success.reasoning +
        (success.toolCalls.length > 0 ? JSON.stringify(success.toolCalls) : ''),
    );
    const inputTokens = actualUsage?.inputTokens ?? input.inputEstimate;
    const outputTokens = actualUsage?.outputTokens ?? outputEstimate;
    const cachedTokens = actualUsage?.cachedTokens ?? 0;
    const estimated = !actualUsage;
    const costUsd = this.costFor(candidate.model, inputTokens, outputTokens);
    const durationMs = completedAt - success.startedAt;
    const ttftMs =
      success.firstOutputAt !== null ? success.firstOutputAt - success.startedAt : null;
    const generationMs =
      success.firstOutputAt !== null ? Math.max(0, completedAt - success.firstOutputAt) : null;
    const tokensPerSec =
      generationMs !== null && generationMs > 0 ? outputTokens / (generationMs / 1000) : null;
    const existingToolCallIds = new Set(
      this.db
        .select({ toolCallId: toolCallsTable.toolCallId })
        .from(toolCallsTable)
        .where(eq(toolCallsTable.chatId, chatId))
        .all()
        .map((row) => row.toolCallId),
    );
    const consistentCalls = success.toolCalls.map((call) => {
      let id = call.id || createId('call');
      if (existingToolCallIds.has(id)) id = createId('call');
      existingToolCallIds.add(id);
      return { ...call, id };
    });
    const toolCallsJson = consistentCalls.length > 0 ? JSON.stringify(consistentCalls) : null;

    if (success.messageCreated) {
      this.db
        .update(messagesTable)
        .set({
          content: success.content,
          reasoning: success.reasoning || null,
          toolCallsJson,
          status: 'complete',
          modelDbId: candidate.model.id,
          providerName: candidate.model.provider.name,
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          cachedTokens,
          costUsd,
          durationMs,
          ttftMs,
          finishReason: success.finishReason,
          errorCode: null,
          errorMessage: null,
        })
        .where(eq(messagesTable.id, success.messageId))
        .run();
    } else {
      const createdAt = nextMessageTimestamp(this.db, chatId);
      this.db
        .insert(messagesTable)
        .values({
          id: success.messageId,
          chatId,
          role: 'assistant',
          content: success.content,
          reasoning: success.reasoning || null,
          toolCallsJson,
          toolCallId: null,
          name: null,
          status: 'complete',
          modelDbId: candidate.model.id,
          providerName: candidate.model.provider.name,
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          cachedTokens,
          costUsd,
          durationMs,
          ttftMs,
          finishReason: success.finishReason,
          errorCode: null,
          errorMessage: null,
          attachmentsJson: null,
          contextJson: null,
          createdAt,
        })
        .run();
    }

    const messageRow = this.db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.id, success.messageId))
      .get()!;
    const messageDto = mapMessageRow(messageRow);
    if (!success.messageCreated) {
      this.events.publish(chatId, { type: 'message.created', message: messageDto });
    }
    this.events.publish(chatId, { type: 'message.completed', message: messageDto });

    this.insertUsageRecord({
      chatId,
      projectId: this.getChat(chatId).projectId,
      agentRunId: runId,
      candidate,
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      estimated,
      durationMs,
      ttftMs,
      generationMs,
      tokensPerSec,
      status: 'success',
      errorCode: null,
      createdAt: completedAt,
    });
    const run = this.getRun(runId);
    this.updateRun(runId, {
      inputTokens: run.inputTokens + inputTokens,
      outputTokens: run.outputTokens + outputTokens,
      costUsd: run.costUsd + costUsd,
      steps: run.steps + 1,
      consecutiveErrors: 0,
    });
    this.publishRunUsage(chatId, {
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      estimated,
      durationMs,
      ttftMs,
      tokensPerSec,
    });

    if (consistentCalls.length > 0) {
      const assistantCreatedAt = messageRow.createdAt;
      let toolCreatedAt = Math.max(Date.now(), assistantCreatedAt + 1);
      for (const call of consistentCalls) {
        const existing = this.db
          .select()
          .from(toolCallsTable)
          .where(
            and(
              eq(toolCallsTable.chatId, chatId),
              eq(toolCallsTable.toolCallId, call.id),
            ),
          )
          .get();
        if (existing) {
          continue;
        }
        const rowId = createId('tool');
        this.db
          .insert(toolCallsTable)
          .values({
            id: rowId,
            chatId,
            messageId: success.messageId,
            toolCallId: call.id,
            name: call.name,
            argumentsJson: JSON.stringify(call.arguments ?? {}),
            status: 'pending',
            result: null,
            error: null,
            exitCode: null,
            durationMs: null,
            checkpointId: null,
            createdAt: toolCreatedAt,
            startedAt: null,
            completedAt: null,
          })
          .run();
        toolCreatedAt += 1;
        const toolRow = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, rowId)).get();
        if (toolRow) this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(toolRow) });
      }
      return 'progressed';
    }

    this.completeRun(chatId, runId);
    return 'completed';
  }

  private async recordFailedAttempt(input: {
    chatId: string;
    runId: string;
    projectId: string | null;
    candidate: Candidate;
    failure: AttemptFailureInfo;
  }): Promise<void> {
    const { failure, candidate, chatId, runId, projectId } = input;
    const actual = failure.usage;
    const outputEstimate = estimateTokens(
      failure.content +
        failure.reasoning +
        (failure.toolCalls.length > 0 ? JSON.stringify(failure.toolCalls) : ''),
    );
    const inputTokens = actual?.inputTokens ?? failure.inputEstimate;
    const outputTokens = actual?.outputTokens ?? outputEstimate;
    const cachedTokens = actual?.cachedTokens ?? 0;
    const estimated = !actual;
    const costUsd = this.costFor(candidate.model, inputTokens, outputTokens);
    const completedAt = Date.now();
    const ttftMs =
      failure.firstOutputAt !== null ? failure.firstOutputAt - failure.startedAt : null;
    const generationMs =
      failure.firstOutputAt !== null ? Math.max(0, completedAt - failure.firstOutputAt) : null;
    const tokensPerSec =
      generationMs !== null && generationMs > 0 ? outputTokens / (generationMs / 1000) : null;
    const code = clientProviderCode(failure.error.code);
    const message = redactWithSecrets(failure.error.message, candidate.secrets);

    if (failure.messageCreated) {
      this.db
        .update(messagesTable)
        .set({
          content: failure.content,
          reasoning: failure.reasoning || null,
          toolCallsJson: null,
          status: 'error',
          modelDbId: candidate.model.id,
          providerName: candidate.model.provider.name,
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          cachedTokens,
          costUsd,
          durationMs: failure.durationMs,
          ttftMs,
          finishReason: null,
          errorCode: code,
          errorMessage: message,
        })
        .where(eq(messagesTable.id, failure.messageId))
        .run();
      const row = this.db
        .select()
        .from(messagesTable)
        .where(eq(messagesTable.id, failure.messageId))
        .get();
      if (row) this.events.publish(chatId, { type: 'message.completed', message: mapMessageRow(row) });
    }

    this.insertUsageRecord({
      chatId,
      projectId,
      agentRunId: runId,
      candidate,
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      estimated,
      durationMs: failure.durationMs,
      ttftMs,
      generationMs,
      tokensPerSec,
      status: failure.aborted ? 'cancelled' : 'error',
      errorCode: code,
      createdAt: completedAt,
    });
    const run = this.getRun(runId);
    this.updateRun(runId, {
      inputTokens: run.inputTokens + inputTokens,
      outputTokens: run.outputTokens + outputTokens,
      costUsd: run.costUsd + costUsd,
      consecutiveErrors: failure.aborted ? run.consecutiveErrors : run.consecutiveErrors + 1,
    });
    this.publishRunUsage(chatId, {
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      estimated,
      durationMs: failure.durationMs,
      ttftMs,
      tokensPerSec,
    });
  }

  private async processPendingTools(
    chatId: string,
    runId: string,
    controller: AbortController,
  ): Promise<ToolPhaseOutcome> {
    const chat = this.getChat(chatId);
    const projectId = chat.projectId;
    const rows = this.allMessages(chatId);
    let assistantIndex = -1;
    let assistant: MessageRow | null = null;
    let calls: ToolCall[] = [];
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      if (row.role === 'tool') continue;
      if (row.role === 'assistant') {
        const candidateCalls = parseJsonArray<ToolCall>(row.toolCallsJson);
        if (candidateCalls.length > 0 && row.status !== 'error') {
          assistant = row;
          assistantIndex = index;
          calls = candidateCalls;
        }
        break;
      }
      if (row.role === 'user') break;
    }
    if (!assistant || assistantIndex === -1 || calls.length === 0) return 'none';

    const resultIds = new Set(
      rows
        .slice(assistantIndex + 1)
        .filter((row) => row.role === 'tool' && row.toolCallId)
        .map((row) => row.toolCallId!),
    );
    if (calls.every((call) => resultIds.has(call.id))) return 'none';

    let toolRows = this.db
      .select()
      .from(toolCallsTable)
      .where(eq(toolCallsTable.messageId, assistant.id))
      .orderBy(asc(toolCallsTable.createdAt))
      .all();
    const byCallId = new Map(toolRows.map((row) => [row.toolCallId, row]));
    let missingCreatedAt = Math.max(Date.now(), assistant.createdAt + 1);
    for (let index = 0; index < calls.length; index += 1) {
      const call = calls[index]!;
      if (byCallId.has(call.id)) continue;
      const id = createId('tool');
      this.db
        .insert(toolCallsTable)
        .values({
          id,
          chatId,
          messageId: assistant.id,
          toolCallId: call.id,
          name: call.name,
          argumentsJson: JSON.stringify(call.arguments ?? {}),
          status: 'pending',
          result: null,
          error: null,
          exitCode: null,
          durationMs: null,
          checkpointId: null,
          createdAt: missingCreatedAt,
          startedAt: null,
          completedAt: null,
        })
        .run();
      missingCreatedAt += 1;
      const row = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, id)).get()!;
      byCallId.set(call.id, row);
      this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(row) });
    }
    toolRows = latestToolCallIds([...byCallId.values()]);
    const settings = getSettings(this.db);
    const mode = chat.mode as AgentMode;
    let policy = permissionsFromSettings(settings);
    if (projectId) {
      const context = await this.projects.getContext(projectId);
      policy = restrictPolicy(policy, context.permissionsOverlay);
    }

    for (const row of toolRows) {
      if (row.status !== 'pending') continue;
      if (resultIds.has(row.toolCallId)) continue;
      const parsedArgs = parseJsonSafe(row.argumentsJson);
      const permission = evaluateToolPermission({
        toolName: row.name,
        args: parsedArgs,
        mode,
        policy,
      });
      const now = Date.now();
      if (permission.decision === 'deny') {
        this.db
          .update(toolCallsTable)
          .set({
            status: 'denied',
            error: permission.reason,
            completedAt: now,
          })
          .where(eq(toolCallsTable.id, row.id))
          .run();
      } else if (permission.requiresApproval) {
        this.db
          .update(toolCallsTable)
          .set({ status: 'pending_approval' })
          .where(eq(toolCallsTable.id, row.id))
          .run();
      } else {
        this.db
          .update(toolCallsTable)
          .set({ status: 'approved' })
          .where(eq(toolCallsTable.id, row.id))
          .run();
      }
      const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
      const dto = mapToolCallRow(updated);
      this.events.publish(chatId, { type: 'tool.updated', toolCall: dto });
    }

    const refreshedRows = this.db
      .select()
      .from(toolCallsTable)
      .where(eq(toolCallsTable.messageId, assistant.id))
      .orderBy(asc(toolCallsTable.createdAt))
      .all();
    const refreshedByCallId = new Map(refreshedRows.map((row) => [row.toolCallId, row]));
    const pendingApprovals = calls
      .map((call) => refreshedByCallId.get(call.id))
      .filter((row): row is ToolCallRow => Boolean(row && row.status === 'pending_approval'));
    if (pendingApprovals.length > 0) {
      for (const row of pendingApprovals) {
        this.events.publish(chatId, {
          type: 'tool.approval_required',
          toolCall: mapToolCallRow(row),
        });
      }
      this.pauseForApproval(chatId, runId);
      return 'waiting_approval';
    }

    if (controller.signal.aborted) {
      this.pauseRun(chatId, runId, null, null);
      return 'aborted';
    }

    const executable = calls
      .map((call) => refreshedByCallId.get(call.id))
      .filter((row): row is ToolCallRow => Boolean(row && !resultIds.has(row.toolCallId)));
    if (executable.length === 0) return 'none';

    let checkpointId: string | null = null;
    if (
      projectId &&
      executable.some(
        (row) => FILE_MUTATING_TOOLS.has(row.name) && row.status !== 'denied',
      )
    ) {
      checkpointId = createId('checkpoint');
      const now = Date.now();
      const label = `Before step ${this.getRun(runId).steps + 1}`;
      this.db
        .insert(checkpointsTable)
        .values({
          id: checkpointId,
          projectId,
          chatId,
          messageId: assistant.id,
          label,
          createdAt: now,
          restoredAt: null,
          kind: 'changes',
          fileCount: null,
          totalBytes: null,
        })
        .run();
      const checkpointRow = this.db
        .select()
        .from(checkpointsTable)
        .where(eq(checkpointsTable.id, checkpointId))
        .get()!;
      const checkpointRawKind = checkpointRow.kind;
      const checkpointKind =
        checkpointRawKind === 'snapshot' || checkpointRawKind === 'changes'
          ? checkpointRawKind
          : null;
      const checkpointDto: CheckpointDto = {
        id: checkpointRow.id,
        projectId: checkpointRow.projectId,
        chatId: checkpointRow.chatId,
        messageId: checkpointRow.messageId,
        label: checkpointRow.label,
        createdAt: checkpointRow.createdAt,
        restoredAt: checkpointRow.restoredAt,
        kind: checkpointKind,
        fileCount: checkpointRow.fileCount,
        totalBytes: checkpointRow.totalBytes,
      };
      this.events.publish(chatId, { type: 'checkpoint.created', checkpoint: checkpointDto });
    }

    for (const call of calls) {
      if (resultIds.has(call.id)) continue;
      const row = refreshedByCallId.get(call.id);
      if (!row) continue;
      if (row.status === 'pending_approval') {
        this.pauseForApproval(chatId, runId);
        return 'waiting_approval';
      }
      if (row.status === 'denied') {
        const resultText = row.error
          ? `Denied by permission policy: ${row.error}`
          : 'Denied by user.';
        const now = Date.now();
        this.db
          .update(toolCallsTable)
          .set({ result: resultText, completedAt: row.completedAt ?? now })
          .where(eq(toolCallsTable.id, row.id))
          .run();
        const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
        this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(updated) });
        this.appendToolMessage(chatId, row.name, row.toolCallId, resultText);
        resultIds.add(call.id);
        continue;
      }
      if (row.status === 'completed' || row.status === 'error') {
        this.appendToolMessage(
          chatId,
          row.name,
          row.toolCallId,
          row.result ?? row.error ?? 'The tool finished.',
        );
        resultIds.add(call.id);
        continue;
      }
      if (row.status !== 'approved' && row.status !== 'running') {
        this.db
          .update(toolCallsTable)
          .set({ status: 'approved' })
          .where(eq(toolCallsTable.id, row.id))
          .run();
      }

      const startedAt = Date.now();
      this.db
        .update(toolCallsTable)
        .set({
          status: 'running',
          startedAt,
          completedAt: null,
          result: null,
          error: null,
          checkpointId: FILE_MUTATING_TOOLS.has(row.name) ? checkpointId : null,
        })
        .where(eq(toolCallsTable.id, row.id))
        .run();
      const runningRow = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
      this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(runningRow) });

      try {
        const outcome = await this.tools.execute({
          toolName: row.name,
          rawArgs: parseJsonSafe(row.argumentsJson),
          chatId,
          projectId,
          messageId: assistant.id,
          checkpointId: FILE_MUTATING_TOOLS.has(row.name) ? checkpointId : null,
          mode,
          signal: controller.signal,
        });
        const completedAt = Date.now();
        this.db
          .update(toolCallsTable)
          .set({
            status: outcome.isError ? 'error' : 'completed',
            result: outcome.result,
            error: outcome.isError ? outcome.result : null,
            exitCode: outcome.exitCode,
            completedAt,
            durationMs: completedAt - startedAt,
            checkpointId: FILE_MUTATING_TOOLS.has(row.name) ? checkpointId : null,
          })
          .where(eq(toolCallsTable.id, row.id))
          .run();
        const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
        this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(updated) });
        this.appendToolMessage(chatId, row.name, row.toolCallId, outcome.result);
        const currentRun = this.getRun(runId);
        if (currentRun.consecutiveErrors !== 0) {
          this.updateRun(runId, { consecutiveErrors: 0 });
        }
      } catch (error) {
        const aborted = controller.signal.aborted;
        const errorMessage = aborted
          ? 'Stopped by user.'
          : error instanceof Error
            ? error.message
            : 'Tool execution failed.';
        const resultText = `Error: ${errorMessage}`;
        const completedAt = Date.now();
        this.db
          .update(toolCallsTable)
          .set({
            status: 'error',
            result: resultText,
            error: errorMessage.slice(0, 4000),
            completedAt,
            durationMs: completedAt - startedAt,
            checkpointId: FILE_MUTATING_TOOLS.has(row.name) ? checkpointId : null,
          })
          .where(eq(toolCallsTable.id, row.id))
          .run();
        const updated = this.db.select().from(toolCallsTable).where(eq(toolCallsTable.id, row.id)).get()!;
        this.events.publish(chatId, { type: 'tool.updated', toolCall: mapToolCallRow(updated) });
        this.appendToolMessage(chatId, row.name, row.toolCallId, resultText);
        const currentRun = this.getRun(runId);
        this.updateRun(runId, {
          consecutiveErrors: aborted ? currentRun.consecutiveErrors : currentRun.consecutiveErrors + 1,
        });
      }
      resultIds.add(call.id);

      if (controller.signal.aborted) {
        this.pauseRun(chatId, runId, null, null);
        return 'aborted';
      }

      const recentRows = this.db
        .select({
          name: toolCallsTable.name,
          argumentsJson: toolCallsTable.argumentsJson,
          status: toolCallsTable.status,
        })
        .from(toolCallsTable)
        .where(eq(toolCallsTable.chatId, chatId))
        .orderBy(asc(toolCallsTable.createdAt))
        .all()
        .filter((item) => item.status === 'completed' || item.status === 'error')
        .slice(-Math.max(3, settings.loopDetectionThreshold + 2));
      const repeated = detectRepeatedToolCalls(
        recentRows.map((item) => ({ name: item.name, argumentsJson: item.argumentsJson })),
        settings.loopDetectionThreshold,
      );
      if (repeated) {
        this.pauseRun(
          chatId,
          runId,
          'LOOP_DETECTED',
          `The same tool call was repeated ${repeated.count} times. Review the plan before continuing.`,
        );
        return 'paused';
      }
    }

    return 'progressed';
  }

  private appendToolMessage(
    chatId: string,
    name: string,
    toolCallId: string,
    content: string,
  ): void {
    const existing = this.db
      .select({ id: messagesTable.id })
      .from(messagesTable)
      .where(
        and(
          eq(messagesTable.chatId, chatId),
          eq(messagesTable.toolCallId, toolCallId),
        ),
      )
      .get();
    if (existing) return;
    const id = createId('msg');
    const createdAt = nextMessageTimestamp(this.db, chatId);
    this.db
      .insert(messagesTable)
      .values({
        id,
        chatId,
        role: 'tool',
        content: content.slice(0, 250_000),
        reasoning: null,
        toolCallsJson: null,
        toolCallId,
        name,
        status: 'complete',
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
        createdAt,
      })
      .run();
    const row = this.db.select().from(messagesTable).where(eq(messagesTable.id, id)).get();
    if (row) this.events.publish(chatId, { type: 'message.created', message: mapMessageRow(row) });
  }

  private completeRun(chatId: string, runId: string): void {
    const run = this.getRun(runId);
    const now = Date.now();
    const activeMs = activeRunElapsedMs(run, now);
    this.updateRun(runId, {
      status: 'completed',
      activeMs,
      segmentStartedAt: null,
      finishedAt: now,
      errorCode: null,
      errorMessage: null,
    });
    this.setChatStatus(chatId, 'idle', { runId });
    this.events.publish(chatId, { type: 'run.completed', runId });
  }

  private failRun(chatId: string, runId: string, code: string, message: string): void {
    const run = this.getRun(runId);
    const now = Date.now();
    const activeMs = activeRunElapsedMs(run, now);
    const safeMessage = message.slice(0, 4000);
    this.updateRun(runId, {
      status: 'error',
      activeMs,
      segmentStartedAt: null,
      finishedAt: now,
      errorCode: code,
      errorMessage: safeMessage,
    });
    this.setChatStatus(chatId, 'error', {
      errorCode: code,
      errorMessage: safeMessage,
      runId,
    });
    this.events.publish(chatId, {
      type: 'run.error',
      code,
      message: safeMessage,
      recoverable: false,
    });
  }

  private pauseRun(
    chatId: string,
    runId: string,
    errorCode: string | null,
    errorMessage: string | null,
  ): void {
    const run = this.getRun(runId);
    const now = Date.now();
    const activeMs = activeRunElapsedMs(run, now);
    const safeMessage = errorMessage ? errorMessage.slice(0, 4000) : null;
    this.updateRun(runId, {
      status: 'paused',
      activeMs,
      segmentStartedAt: null,
      finishedAt: null,
      errorCode,
      errorMessage: safeMessage,
    });
    this.setChatStatus(chatId, 'paused', {
      errorCode,
      errorMessage: safeMessage,
      runId,
    });
    this.events.publish(chatId, {
      type: 'run.paused',
      runId,
      code: errorCode,
    });
  }

  private pauseForApproval(chatId: string, runId: string): void {
    const run = this.getRun(runId);
    const now = Date.now();
    const activeMs = activeRunElapsedMs(run, now);
    this.updateRun(runId, {
      status: 'awaiting_approval',
      activeMs,
      segmentStartedAt: null,
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
    });
    this.setChatStatus(chatId, 'awaiting_approval', { runId });
  }
}
