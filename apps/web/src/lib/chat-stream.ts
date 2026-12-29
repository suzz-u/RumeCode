import type { AgentStreamEvent, ChatDetailsDto } from '@rumecode/shared';

function upsertBy<T>(
  items: T[],
  predicate: (item: T) => boolean,
  next: T,
): T[] {
  const index = items.findIndex(predicate);
  if (index === -1) return [...items, next];
  const copy = [...items];
  copy[index] = next;
  return copy;
}

export function applyAgentEvent(
  details: ChatDetailsDto,
  event: AgentStreamEvent,
): ChatDetailsDto {
  switch (event.type) {
    case 'chat.status':
      return {
        ...details,
        status: event.status,
        errorCode: event.errorCode ?? null,
        errorMessage: event.errorMessage ?? null,
      };
    case 'chat.compacted':
      return {
        ...details,
        summary: event.summary,
        summaryThroughMessageId: event.summaryThroughMessageId,
        updatedAt: event.updatedAt,
      };
    case 'message.created':
    case 'message.completed': {
      const messages = upsertBy(
        details.messages,
        (message) => message.id === event.message.id,
        event.message,
      ).sort((left, right) => left.createdAt - right.createdAt);
      return { ...details, messages };
    }
    case 'message.delta': {
      const messages = details.messages.map((message) =>
        message.id === event.messageId
          ? { ...message, content: message.content + event.delta, status: 'streaming' }
          : message,
      );
      return { ...details, messages };
    }
    case 'message.reasoning_delta': {
      const messages = details.messages.map((message) =>
        message.id === event.messageId
          ? {
              ...message,
              reasoning: `${message.reasoning ?? ''}${event.delta}`,
              status: 'streaming',
            }
          : message,
      );
      return { ...details, messages };
    }
    case 'tool.updated':
    case 'tool.approval_required': {
      const toolCalls = upsertBy(
        details.toolCalls,
        (tool) => tool.toolCallId === event.toolCall.toolCallId,
        event.toolCall,
      );
      return { ...details, toolCalls };
    }
    case 'checkpoint.created': {
      const checkpoints = upsertBy(
        details.checkpoints,
        (checkpoint) => checkpoint.id === event.checkpoint.id,
        event.checkpoint,
      );
      return { ...details, checkpoints };
    }
    case 'task.updated': {
      const tasks = upsertBy(
        details.tasks,
        (task) => task.id === event.task.id,
        event.task,
      );
      return { ...details, tasks };
    }
    default:
      return details;
  }
}
