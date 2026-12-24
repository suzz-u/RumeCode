import { desc, eq } from 'drizzle-orm';
import {
  estimateTokens,
  parseJsonArray,
  type AgentMode,
  type AgentRunDto,
  type AgentRunStatus,
  type ChatAttachment,
  type ChatStatus,
  type MessageDto,
  type ProviderContentPart,
  type ProviderMessage,
  type Settings,
  type ToolCall,
  type ToolCallDto,
  type ToolCallStatus,
} from '@rumecode/shared';
import { buildSystemPrompt } from '@rumecode/agent';
import {
  agentRuns as agentRunsTable,
  messages as messagesTable,
  toolCalls as toolCallsTable,
  type RumeDatabase,
} from '@rumecode/database';

export type MessageRow = typeof messagesTable.$inferSelect;
export type ToolCallRow = typeof toolCallsTable.$inferSelect;
export type AgentRunRow = typeof agentRunsTable.$inferSelect;

export interface ProjectPromptContext {
  project: {
    name: string;
    description: string;
    customInstructions: string;
  } | null;
  agentsInstructions: string | null;
  instructionsFile: string | null;
}

export function mapMessageRow(row: MessageRow): MessageDto {
  return {
    id: row.id,
    chatId: row.chatId,
    role: row.role as MessageDto['role'],
    content: row.content,
    reasoning: row.reasoning,
    toolCalls: parseJsonArray<ToolCall>(row.toolCallsJson),
    toolCallId: row.toolCallId,
    name: row.name,
    status: row.status,
    modelDbId: row.modelDbId,
    providerName: row.providerName,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    cachedTokens: row.cachedTokens,
    costUsd: row.costUsd,
    durationMs: row.durationMs,
    ttftMs: row.ttftMs,
    finishReason: row.finishReason,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    attachments: parseJsonArray<ChatAttachment>(row.attachmentsJson),
    createdAt: row.createdAt,
  };
}

export function mapToolCallRow(row: ToolCallRow): ToolCallDto {
  let args: unknown = {};
  try {
    args = JSON.parse(row.argumentsJson) as unknown;
  } catch {
    args = row.argumentsJson;
  }
  return {
    id: row.id,
    chatId: row.chatId,
    messageId: row.messageId,
    toolCallId: row.toolCallId,
    name: row.name,
    arguments: args,
    status: row.status as ToolCallStatus,
    result: row.result,
    error: row.error,
    exitCode: row.exitCode,
    durationMs: row.durationMs,
    checkpointId: row.checkpointId,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
  };
}

export function mapAgentRunRow(row: AgentRunRow): AgentRunDto {
  return {
    id: row.id,
    chatId: row.chatId,
    status: row.status as AgentRunStatus,
    steps: row.steps,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    costUsd: row.costUsd,
    consecutiveErrors: row.consecutiveErrors,
    activeMs: row.activeMs,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
  };
}

export function nextMessageTimestamp(db: RumeDatabase, chatId: string): number {
  const last = db
    .select({ createdAt: messagesTable.createdAt })
    .from(messagesTable)
    .where(eq(messagesTable.chatId, chatId))
    .orderBy(desc(messagesTable.createdAt))
    .limit(1)
    .get();
  return Math.max(Date.now(), (last?.createdAt ?? 0) + 1);
}

export function activeRunElapsedMs(run: AgentRunRow, now = Date.now()): number {
  return run.activeMs + (run.segmentStartedAt !== null ? Math.max(0, now - run.segmentStartedAt) : 0);
}

export function buildSystemContent(input: {
  chat: { mode: ChatStatus | string; summary: string | null };
  projectContext: ProjectPromptContext;
  settings: Settings;
  mode: AgentMode;
}): string {
  const { projectContext, settings, mode } = input;
  const customParts = [
    projectContext.project?.customInstructions?.trim() ?? '',
    projectContext.instructionsFile?.trim() ?? '',
  ].filter(Boolean);
  const base = buildSystemPrompt({
    mode,
    projectName: projectContext.project?.name ?? null,
    projectDescription: projectContext.project?.description ?? null,
    projectInstructions: customParts.join('\n\n') || null,
    agentsInstructions: projectContext.agentsInstructions,
    aiLanguage: settings.aiLanguage,
    hasProject: Boolean(projectContext.project),
  });
  if (input.chat.summary?.trim()) {
    return `${base}\n\nConversation summary from earlier turns (trust this summary for older context):\n${input.chat.summary.trim()}`;
  }
  return base;
}

export function rowsAfterSummary(
  rows: MessageRow[],
  summaryThroughMessageId: string | null,
): MessageRow[] {
  if (!summaryThroughMessageId) return rows;
  const index = rows.findIndex((row) => row.id === summaryThroughMessageId);
  if (index === -1) return rows;
  return rows.slice(index + 1);
}

function contextTextFromJson(value: string | null): string {
  if (!value) return '';
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>).contextText === 'string'
    ) {
      return (parsed as Record<string, unknown>).contextText as string;
    }
  } catch {
    // Ignore malformed context metadata.
  }
  return '';
}

export function buildProviderMessages(input: {
  rows: MessageRow[];
  modelVision: boolean;
}): ProviderMessage[] {
  const messages: ProviderMessage[] = [];
  for (const row of input.rows) {
    if (row.role === 'user') {
      const textParts = [row.content];
      const contextText = contextTextFromJson(row.contextJson);
      if (contextText) textParts.push(`Context referenced by the user:\n${contextText}`);
      const attachments = parseJsonArray<ChatAttachment>(row.attachmentsJson);
      const images: Array<{ mime: string; dataBase64: string }> = [];
      let hasImages = false;
      for (const attachment of attachments) {
        if (attachment.kind === 'text' && attachment.text) {
          textParts.push(`Attached text file (${attachment.name}):\n${attachment.text}`);
        } else if (attachment.kind === 'image' && attachment.dataBase64) {
          hasImages = true;
          if (input.modelVision) {
            images.push({ mime: attachment.mime, dataBase64: attachment.dataBase64 });
          } else {
            textParts.push(`[Image attachment omitted because this model has no image input: ${attachment.name}]`);
          }
        }
      }
      const text = textParts.filter((part) => part !== '').join('\n\n');
      if (images.length > 0) {
        const parts: ProviderContentPart[] = [];
        parts.push({ type: 'text', text: text || 'See the attached image.' });
        for (const image of images) {
          parts.push({ type: 'image', mime: image.mime, dataBase64: image.dataBase64 });
        }
        messages.push({ role: 'user', content: parts });
      } else {
        messages.push({ role: 'user', content: text });
      }
      continue;
    }
    if (row.role === 'assistant') {
      const toolCalls = parseJsonArray<ToolCall>(row.toolCallsJson);
      if (row.status === 'error' && toolCalls.length === 0) continue;
      if (!row.content && toolCalls.length === 0) continue;
      messages.push({
        role: 'assistant',
        content: row.content,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      });
      continue;
    }
    if (row.role === 'tool') {
      if (!row.toolCallId) continue;
      messages.push({
        role: 'tool',
        toolCallId: row.toolCallId,
        name: row.name ?? 'tool',
        content: row.content,
      });
      continue;
    }
    if (row.role === 'system') {
      messages.push({ role: 'system', content: row.content });
    }
  }
  return messages;
}

export function stripImages(messages: ProviderMessage[]): ProviderMessage[] {
  return messages.map((message) => {
    if ((message.role === 'user' || message.role === 'system') && Array.isArray(message.content)) {
      const text = message.content
        .map((part) => (part.type === 'text' ? part.text : `[image omitted: ${part.mime}]`))
        .join('\n');
      return { role: message.role, content: text };
    }
    return message;
  });
}

export function estimateProviderInputTokens(messages: ProviderMessage[], toolsJson: string): number {
  let tokens = estimateTokens(toolsJson);
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'user') {
      if (typeof message.content === 'string') tokens += estimateTokens(message.content) + 4;
      else {
        tokens += 4;
        for (const part of message.content) {
          tokens += part.type === 'text' ? estimateTokens(part.text) : 1024;
        }
      }
    } else if (message.role === 'assistant') {
      tokens += estimateTokens(message.content) + 4;
      for (const call of message.toolCalls ?? []) {
        tokens += estimateTokens(call.name) + estimateTokens(JSON.stringify(call.arguments ?? {})) + 8;
      }
    } else {
      tokens += estimateTokens(message.content) + 8;
    }
  }
  return tokens;
}
