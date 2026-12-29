import { and, asc, desc, eq, like } from 'drizzle-orm';
import {
  createId,
  formatBytes,
  parseJsonArray,
  type AgentMode,
  type ChatAttachment,
  type ChatDetailsDto,
  type ChatSummaryDto,
  type CheckpointDto,
  type MessageDto,
  type ProjectDto,
  type TaskDto,
  type ToolCall,
  type ToolCallDto,
} from '@rumecode/shared';
import {
  agentRuns as agentRunsTable,
  chats as chatsTable,
  checkpoints as checkpointsTable,
  messages as messagesTable,
  tasks as tasksTable,
  toolCalls as toolCallsTable,
  type RumeDatabase,
} from '@rumecode/database';
import { ApiError, conflict, notFound } from '../lib/errors';
import type { ChatEventBus } from '../lib/event-bus';
import type { RunnerClient, RunnerFileNode } from '../lib/runner-client';
import type { AgentRunner } from './agent-runner';
import {
  mapAgentRunRow,
  mapMessageRow,
  mapToolCallRow,
  nextMessageTimestamp,
  type MessageRow,
} from './agent-context';
import type { ModelService } from './models';
import type { ProjectService } from './projects';
import { getSettings } from './settings';
import { computeChatUsage } from './usage';

type ChatRow = typeof chatsTable.$inferSelect;

export interface ChatListQuery {
  q?: string;
  projectId?: string;
  limit?: number;
}

export interface ChatSendInput {
  content: string;
  attachments: ChatAttachment[];
  mode?: AgentMode;
  modelId?: string | null;
  maxCostUsd?: number | null;
  selectionContext?: { path: string; text: string };
}

interface Mention {
  type: 'file' | 'folder' | 'git' | 'terminal' | 'selection';
  path?: string;
}

function deriveChatTitle(content: string, attachments: ChatAttachment[]): string {
  const source = content.trim() || attachments[0]?.name || '';
  if (!source) return '';
  const firstLine = source.split('\n').find((line) => line.trim())?.trim() ?? source;
  const cleaned = firstLine
    .replace(/^#+\s*/, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 60);
}

function mapChatSummary(row: ChatRow, extra?: Partial<ChatSummaryDto>): ChatSummaryDto {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    mode: row.mode as AgentMode,
    modelId: row.modelId,
    maxCostUsd: row.maxCostUsd,
    pinned: row.pinned,
    parentId: row.parentId,
    status: row.status as ChatSummaryDto['status'],
    summary: row.summary,
    summaryThroughMessageId: row.summaryThroughMessageId,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...extra,
  };
}

function mapCheckpoint(row: typeof checkpointsTable.$inferSelect): CheckpointDto {
  const rawKind = row.kind;
  const kind = rawKind === 'snapshot' || rawKind === 'changes' ? rawKind : null;
  return {
    id: row.id,
    projectId: row.projectId,
    chatId: row.chatId,
    messageId: row.messageId,
    label: row.label,
    createdAt: row.createdAt,
    restoredAt: row.restoredAt,
    kind,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
  };
}

function mapTask(row: typeof tasksTable.$inferSelect): TaskDto {
  return {
    id: row.id,
    chatId: row.chatId,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    status: row.status as TaskDto['status'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function treeToText(entries: RunnerFileNode[], indent = 0): string {
  const lines: string[] = [];
  for (const entry of entries) {
    const prefix = '  '.repeat(indent);
    if (entry.type === 'directory') {
      lines.push(`${prefix}${entry.name}/`);
      if (entry.children) lines.push(...treeToText(entry.children, indent + 1));
    } else {
      lines.push(`${prefix}${entry.name}`);
    }
    if (lines.length > 300) break;
  }
  return lines.join('\n');
}

function extractMentions(content: string): Mention[] {
  const mentions: Mention[] = [];
  const seen = new Set<string>();
  const regex = /@(file|folder):(?:"([^"]+)"|([^\s@]+))|@(git|terminal|selection)\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    if (match[1] === 'file' || match[1] === 'folder') {
      let path = match[2] ?? match[3] ?? '';
      if (!match[2]) path = path.replace(/[.,;:!?]+$/, '');
      const key = `${match[1]}:${path}`;
      if (!path || seen.has(key)) continue;
      seen.add(key);
      mentions.push({ type: match[1], path });
    } else if (match[4]) {
      const key = match[4];
      if (seen.has(key)) continue;
      seen.add(key);
      mentions.push({ type: match[4] as Mention['type'] });
    }
  }
  return mentions;
}

export class ChatService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly models: ModelService,
    private readonly projects: ProjectService,
    private readonly runner: RunnerClient,
    private readonly agentRunner: AgentRunner,
    private readonly events: ChatEventBus,
  ) {}

  private getRow(id: string): ChatRow {
    const row = this.db.select().from(chatsTable).where(eq(chatsTable.id, id)).get();
    if (!row) throw notFound('CHAT_NOT_FOUND', 'Chat was not found.');
    return row;
  }

  private resolveProject(projectId: string | null): ProjectDto | null {
    if (!projectId) return null;
    return this.projects.get(projectId);
  }

  private resolveModelIdForUpdate(modelId: string | null | undefined): string | null | undefined {
    if (modelId === undefined) return undefined;
    if (modelId === null) return null;
    this.models.get(modelId);
    return modelId;
  }

  list(query: ChatListQuery = {}): ChatSummaryDto[] {
    const limit = Math.max(1, Math.min(500, query.limit ?? 200));
    let rows = this.db.select().from(chatsTable).orderBy(desc(chatsTable.updatedAt)).all();
    if (query.projectId) {
      rows = rows.filter((row) => row.projectId === query.projectId);
    }
    let matchingMessageChats: Set<string> | null = null;
    if (query.q?.trim()) {
      const needle = query.q.trim().toLowerCase();
      const messageMatches = this.db
        .select({ chatId: messagesTable.chatId })
        .from(messagesTable)
        .where(like(messagesTable.content, `%${needle}%`))
        .all();
      matchingMessageChats = new Set(messageMatches.map((row) => row.chatId));
      rows = rows.filter(
        (row) =>
          row.title.toLowerCase().includes(needle) ||
          matchingMessageChats!.has(row.id),
      );
    }
    return rows
      .sort((left, right) => {
        if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
        return right.updatedAt - left.updatedAt;
      })
      .slice(0, limit)
      .map((row) => {
        const last = this.db
          .select({ content: messagesTable.content, role: messagesTable.role })
          .from(messagesTable)
          .where(eq(messagesTable.chatId, row.id))
          .orderBy(desc(messagesTable.createdAt))
          .limit(1)
          .get();
        const messageCount = this.db
          .select({ id: messagesTable.id })
          .from(messagesTable)
          .where(eq(messagesTable.chatId, row.id))
          .all().length;
        return mapChatSummary(row, {
          lastMessagePreview: last ? last.content.slice(0, 160) : null,
          messageCount,
        });
      });
  }

  create(input: {
    projectId?: string | null;
    title?: string;
    mode?: AgentMode;
    modelId?: string | null;
    maxCostUsd?: number | null;
    pinned?: boolean;
  }): ChatSummaryDto {
    const project = this.resolveProject(input.projectId ?? null);
    const settings = getSettings(this.db);
    const mode = input.mode ?? (project ? (project.defaultMode as AgentMode) : settings.defaultMode);
    this.validateMaxCostUsd(input.maxCostUsd);
    const modelId = this.resolveModelIdForUpdate(input.modelId);
    const now = Date.now();
    const id = createId('chat');
    this.db
      .insert(chatsTable)
      .values({
        id,
        projectId: project?.id ?? null,
        title: input.title?.trim() ?? '',
        mode,
        modelId: modelId ?? null,
        maxCostUsd: input.maxCostUsd ?? null,
        pinned: input.pinned ?? false,
        parentId: null,
        summary: null,
        summaryThroughMessageId: null,
        status: 'idle',
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return mapChatSummary(this.getRow(id), { messageCount: 0, lastMessagePreview: null });
  }

  private validateMaxCostUsd(value: number | null | undefined): void {
    if (value === undefined || value === null) return;
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
      throw new ApiError(
        400,
        'INVALID_COST_LIMIT',
        'The chat cost limit must be between 0 and 1,000,000 USD.',
      );
    }
  }

  update(
    id: string,
    input: {
      title?: string;
      mode?: AgentMode;
      modelId?: string | null;
      maxCostUsd?: number | null;
      pinned?: boolean;
      projectId?: string | null;
    },
  ): ChatSummaryDto {
    this.getRow(id);
    this.validateMaxCostUsd(input.maxCostUsd);
    const patch: Partial<typeof chatsTable.$inferInsert> = { updatedAt: Date.now() };
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.mode !== undefined) patch.mode = input.mode;
    if (input.modelId !== undefined) patch.modelId = this.resolveModelIdForUpdate(input.modelId) ?? null;
    if (input.maxCostUsd !== undefined) patch.maxCostUsd = input.maxCostUsd;
    if (input.pinned !== undefined) patch.pinned = input.pinned;
    if (input.projectId !== undefined) {
      const project = this.resolveProject(input.projectId);
      patch.projectId = project?.id ?? null;
    }
    this.db.update(chatsTable).set(patch).where(eq(chatsTable.id, id)).run();
    const row = this.getRow(id);
    return mapChatSummary(row, { messageCount: this.messageCount(id) });
  }

  private messageCount(chatId: string): number {
    return this.db
      .select({ id: messagesTable.id })
      .from(messagesTable)
      .where(eq(messagesTable.chatId, chatId))
      .all().length;
  }

  getDetails(id: string): ChatDetailsDto {
    const chat = this.getRow(id);
    const messageRows = this.db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.chatId, id))
      .orderBy(asc(messagesTable.createdAt))
      .all();
    const toolRows = this.db
      .select()
      .from(toolCallsTable)
      .where(eq(toolCallsTable.chatId, id))
      .orderBy(asc(toolCallsTable.createdAt))
      .all();
    const taskRows = this.db
      .select()
      .from(tasksTable)
      .where(eq(tasksTable.chatId, id))
      .orderBy(asc(tasksTable.createdAt))
      .all();
    const checkpointRows = this.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.chatId, id))
      .orderBy(desc(checkpointsTable.createdAt))
      .all();
    const runRow = this.db
      .select()
      .from(agentRunsTable)
      .where(eq(agentRunsTable.chatId, id))
      .orderBy(desc(agentRunsTable.startedAt))
      .limit(1)
      .get();
    const messages: MessageDto[] = messageRows.map(mapMessageRow);
    const toolCalls: ToolCallDto[] = toolRows.map(mapToolCallRow);
    const tasks = taskRows.map(mapTask);
    const checkpoints = checkpointRows.map(mapCheckpoint);
    const last = messageRows[messageRows.length - 1];
    return {
      ...mapChatSummary(chat, {
        lastMessagePreview: last ? last.content.slice(0, 160) : null,
        messageCount: messageRows.length,
      }),
      messages,
      toolCalls,
      tasks,
      checkpoints,
      activeRun: runRow ? mapAgentRunRow(runRow) : null,
      usage: computeChatUsage(this.db, id),
    };
  }

  delete(id: string): void {
    this.getRow(id);
    if (this.agentRunner.isActive(id)) {
      throw conflict('CHAT_BUSY', 'Stop the agent before deleting this chat.');
    }
    this.db.delete(chatsTable).where(eq(chatsTable.id, id)).run();
    this.events.clear(id);
  }

  clear(id: string): ChatSummaryDto {
    this.getRow(id);
    if (this.agentRunner.isActive(id)) {
      throw conflict('CHAT_BUSY', 'Stop the agent before clearing this chat.');
    }
    const now = Date.now();
    this.db.transaction((tx) => {
      tx.delete(tasksTable).where(eq(tasksTable.chatId, id)).run();
      tx.delete(toolCallsTable).where(eq(toolCallsTable.chatId, id)).run();
      tx.delete(messagesTable).where(eq(messagesTable.chatId, id)).run();
      tx.delete(agentRunsTable).where(eq(agentRunsTable.chatId, id)).run();
      tx.update(checkpointsTable)
        .set({ chatId: null, messageId: null })
        .where(eq(checkpointsTable.chatId, id))
        .run();
      tx.update(chatsTable)
        .set({
          title: '',
          summary: null,
          summaryThroughMessageId: null,
          status: 'idle',
          errorCode: null,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(chatsTable.id, id))
        .run();
    });
    const row = this.getRow(id);
    this.events.publish(id, { type: 'chat.status', status: 'idle', runId: null });
    return mapChatSummary(row, { messageCount: 0, lastMessagePreview: null });
  }

  duplicate(id: string, options: { branch?: boolean } = {}): ChatSummaryDto {
    const original = this.getRow(id);
    if (this.agentRunner.isActive(id)) {
      throw conflict('CHAT_BUSY', 'Stop the agent before duplicating this chat.');
    }
    if (original.status !== 'idle') {
      throw conflict('CHAT_NOT_IDLE', 'Only an idle chat can be duplicated.');
    }
    const newId = createId('chat');
    const now = Date.now();
    const title = original.title
      ? `${original.title}${options.branch ? ' (branch)' : ' (copy)'}`
      : options.branch
        ? 'Branch'
        : 'Copy';
    this.db.transaction((tx) => {
      tx.insert(chatsTable)
        .values({
          id: newId,
          projectId: original.projectId,
          title: title.slice(0, 200),
          mode: original.mode,
          modelId: original.modelId,
          maxCostUsd: original.maxCostUsd,
          pinned: false,
          parentId: options.branch ? original.id : original.parentId,
          summary: null,
          summaryThroughMessageId: null,
          status: 'idle',
          errorCode: null,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const originalMessages = this.db
        .select()
        .from(messagesTable)
        .where(eq(messagesTable.chatId, id))
        .orderBy(asc(messagesTable.createdAt))
        .all();
      const messageIdMap = new Map<string, string>();
      for (const message of originalMessages) {
        const newMessageId = createId('msg');
        messageIdMap.set(message.id, newMessageId);
        tx.insert(messagesTable)
          .values({
            ...message,
            id: newMessageId,
            chatId: newId,
          })
          .run();
      }
      const originalToolCalls = this.db
        .select()
        .from(toolCallsTable)
        .where(eq(toolCallsTable.chatId, id))
        .orderBy(asc(toolCallsTable.createdAt))
        .all();
      for (const toolCall of originalToolCalls) {
        const mappedMessageId = messageIdMap.get(toolCall.messageId);
        if (!mappedMessageId) continue;
        tx.insert(toolCallsTable)
          .values({
            ...toolCall,
            id: createId('tool'),
            chatId: newId,
            messageId: mappedMessageId,
            checkpointId: null,
          })
          .run();
      }
    });
    return mapChatSummary(this.getRow(newId), {
      messageCount: this.messageCount(newId),
    });
  }

  private async buildMentionContext(
    mentions: Mention[],
    projectId: string | null,
    selectionContext?: { path: string; text: string },
  ): Promise<string> {
    if (mentions.length === 0) return '';
    const sections: string[] = [];
    let total = 0;
    const append = (section: string): void => {
      if (total >= 60_000) return;
      const remaining = 60_000 - total;
      const clipped = section.length > remaining ? `${section.slice(0, remaining)}\n… [context truncated]` : section;
      sections.push(clipped);
      total += clipped.length;
    };

    for (const mention of mentions) {
      if (!projectId) {
        append(`[Context ${mention.type}${mention.path ? `:${mention.path}` : ''} unavailable: no project is attached.]`);
        continue;
      }
      try {
        if (mention.type === 'file' && mention.path) {
          const file = await this.runner.readFile(projectId, {
            path: mention.path,
            mode: 'ai',
          });
          if (file.binary) {
            append(`Referenced file ${file.path} (binary, ${formatBytes(file.size)}).`);
          } else {
            append(`Referenced file ${file.path}:\n\`\`\`\n${file.content.slice(0, 20_000)}\n\`\`\``);
          }
        } else if (mention.type === 'folder' && mention.path) {
          const listing = await this.runner.listDirectory(projectId, {
            path: mention.path,
            depth: 1,
            mode: 'ai',
          });
          append(
            `Referenced folder ${listing.path || '.'}:\n${treeToText(listing.entries).slice(0, 12_000)}`,
          );
        } else if (mention.type === 'git') {
          const status = await this.runner.gitStatus(projectId);
          if (!status.isRepo) {
            append('Git context: this project is not a Git repository.');
          } else {
            const changes = status.changes
              .slice(0, 50)
              .map((change) => `${change.status} ${change.path}`)
              .join('\n');
            const diff = await this.runner.gitDiff(projectId, {});
            append(
              `Git status:\nBranch: ${status.branch ?? '(detached)'}\n${changes || 'Working tree clean.'}\n\nGit diff (unstaged, truncated):\n${diff.diff.slice(0, 20_000)}`,
            );
          }
        } else if (mention.type === 'terminal') {
          const processes = await this.runner.listProcesses(projectId);
          const latest = processes.processes[0];
          if (!latest) {
            append('Latest AI command output: no commands have been run in this project.');
          } else {
            const output = await this.runner.getCommandOutput(projectId, latest.commandId, 200);
            append(
              `Latest AI command output (${latest.commandId}, ${latest.status}):\n$ ${latest.command}\n${output.output.slice(0, 16_000)}`,
            );
          }
        } else if (mention.type === 'selection') {
          if (selectionContext?.text?.trim()) {
            append(
              `Editor selection in ${selectionContext.path}:\n\`\`\`\n${selectionContext.text.slice(0, 20_000)}\n\`\`\``,
            );
          } else {
            append('Editor selection: no selection was provided.');
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Context lookup failed.';
        append(`[Context ${mention.type}${mention.path ? `:${mention.path}` : ''} could not be read: ${message}]`);
      }
    }
    return sections.join('\n\n');
  }

  async sendMessage(id: string, input: ChatSendInput): Promise<{ messageId: string; runId: string }> {
    const chat = this.getRow(id);
    if (this.agentRunner.isActive(id)) {
      throw conflict('CHAT_BUSY', 'The agent is already running in this chat.');
    }
    if (chat.status === 'awaiting_approval') {
      throw conflict('APPROVAL_PENDING', 'Approve or deny the pending tool calls before sending a new message.');
    }
    if (chat.status === 'paused') {
      throw conflict('CHAT_PAUSED', 'Resume the paused run before sending a new message.');
    }
    const pendingTools = this.db
      .select({ id: toolCallsTable.id, status: toolCallsTable.status })
      .from(toolCallsTable)
      .where(eq(toolCallsTable.chatId, id))
      .all()
      .filter((row) =>
        ['pending', 'pending_approval', 'approved', 'running'].includes(row.status),
      );
    if (pendingTools.length > 0) {
      throw conflict('TOOL_CALL_PENDING', 'Finish the pending tool calls before sending a new message.');
    }

    const project = chat.projectId ? this.projects.get(chat.projectId) : null;
    const settings = getSettings(this.db);
    const nextMode = input.mode ?? (chat.mode as AgentMode);
    this.validateMaxCostUsd(input.maxCostUsd);
    const explicitModelId =
      input.modelId !== undefined ? this.resolveModelIdForUpdate(input.modelId) : chat.modelId;
    const resolved = this.models.resolveForChat(
      explicitModelId ?? null,
      project?.defaultModelId ?? null,
    );
    const attachments = input.attachments ?? [];
    if (attachments.some((attachment) => attachment.kind === 'image') && !resolved.model.vision) {
      throw new ApiError(
        400,
        'IMAGE_NOT_SUPPORTED',
        'The selected model does not have image input enabled.',
      );
    }
    const content = input.content.trim();
    if (!content && attachments.length === 0 && !input.selectionContext) {
      throw new ApiError(400, 'EMPTY_MESSAGE', 'Write a message or attach a file.');
    }
    const mentions = extractMentions(content);
    if (input.selectionContext && !mentions.some((mention) => mention.type === 'selection')) {
      mentions.push({ type: 'selection' });
    }
    const contextText = await this.buildMentionContext(
      mentions,
      chat.projectId,
      input.selectionContext,
    );
    const title = chat.title.trim() ? chat.title : deriveChatTitle(content, attachments);
    const contextPayload = contextText
      ? JSON.stringify({ contextText })
      : null;
    const now = Date.now();
    const userMessageId = createId('msg');
    const createdAt = nextMessageTimestamp(this.db, id);
    this.db.transaction((tx) => {
      tx.update(chatsTable)
        .set({
          title,
          mode: nextMode,
          modelId: explicitModelId ?? null,
          ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}),
          summaryThroughMessageId: chat.summaryThroughMessageId,
          status: 'queued',
          errorCode: null,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(chatsTable.id, id))
        .run();
      tx.insert(messagesTable)
        .values({
          id: userMessageId,
          chatId: id,
          role: 'user',
          content,
          reasoning: null,
          toolCallsJson: null,
          toolCallId: null,
          name: null,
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
          attachmentsJson: attachments.length > 0 ? JSON.stringify(attachments) : null,
          contextJson: contextPayload,
          createdAt,
        })
        .run();
    });
    const userRow = this.db.select().from(messagesTable).where(eq(messagesTable.id, userMessageId)).get();
    if (userRow) this.events.publish(id, { type: 'message.created', message: mapMessageRow(userRow) });
    const runId = this.agentRunner.createRun(id);
    this.agentRunner.start(id);
    return { messageId: userMessageId, runId };
  }

  regenerateLast(id: string): { runId: string } {
    const chat = this.getRow(id);
    if (this.agentRunner.isActive(id)) {
      throw conflict('CHAT_BUSY', 'Stop the agent before regenerating.');
    }
    if (chat.status === 'awaiting_approval' || chat.status === 'paused') {
      throw conflict('CHAT_PAUSED', 'Finish or resume the current run before regenerating.');
    }
    const rows = this.db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.chatId, id))
      .orderBy(asc(messagesTable.createdAt))
      .all();
    const last = rows[rows.length - 1];
    if (!last || last.role !== 'assistant') {
      throw conflict('NOTHING_TO_REGENERATE', 'The last message is not an assistant response.');
    }
    this.db.transaction((tx) => {
      tx.delete(toolCallsTable).where(eq(toolCallsTable.messageId, last.id)).run();
      tx.delete(messagesTable).where(eq(messagesTable.id, last.id)).run();
      tx.update(chatsTable)
        .set({ status: 'queued', errorCode: null, errorMessage: null, updatedAt: Date.now() })
        .where(eq(chatsTable.id, id))
        .run();
    });
    const runId = this.agentRunner.createRun(id);
    this.agentRunner.start(id);
    return { runId };
  }

  exportMarkdown(id: string): string {
    const chat = this.getRow(id);
    const details = this.getDetails(id);
    const lines: string[] = [
      `# ${chat.title || 'Untitled chat'}`,
      '',
      `- Mode: ${chat.mode}`,
      `- Created: ${new Date(chat.createdAt).toISOString()}`,
      `- Updated: ${new Date(chat.updatedAt).toISOString()}`,
      '',
    ];
    const toolById = new Map(details.toolCalls.map((tool) => [tool.toolCallId, tool]));
    for (const message of details.messages) {
      if (message.role === 'user') {
        lines.push('## User', '', message.content || '(no text)', '');
        for (const attachment of message.attachments) {
          lines.push(`Attachment: ${attachment.name} (${attachment.kind}, ${formatBytes(attachment.size)})`, '');
        }
      } else if (message.role === 'assistant') {
        lines.push('## Assistant', '');
        if (message.content) lines.push(message.content, '');
        if (message.toolCalls.length > 0) {
          for (const call of message.toolCalls) {
            const record = toolById.get(call.id);
            lines.push(
              `Tool call: \`${call.name}\` (${record?.status ?? 'unknown'})`,
              '',
              '```json',
              JSON.stringify(call.arguments ?? {}, null, 2),
              '```',
              '',
            );
            if (record?.result) {
              lines.push('Result:', '', '```', record.result.slice(0, 4000), '```', '');
            }
          }
        }
      } else if (message.role === 'tool') {
        lines.push(`### Tool result: ${message.name ?? 'tool'}`, '', '```', message.content.slice(0, 4000), '```', '');
      }
    }
    return `${lines.join('\n')}\n`;
  }
}
