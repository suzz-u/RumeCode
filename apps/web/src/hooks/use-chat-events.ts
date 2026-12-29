'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AgentStreamEvent, ChatDetailsDto } from '@rumecode/shared';
import { eventStreamUrl } from '@/lib/api';
import { applyAgentEvent } from '@/lib/chat-stream';
import { useLiveStore } from '@/store/live';
import { useAppSettings } from '@/context/app-settings';
import { useToast } from '@/components/toast';

const EVENT_TYPES: AgentStreamEvent['type'][] = [
  'chat.status',
  'chat.compacted',
  'message.created',
  'message.delta',
  'message.reasoning_delta',
  'message.completed',
  'tool.updated',
  'tool.approval_required',
  'checkpoint.created',
  'task.updated',
  'run.usage',
  'run.error',
  'run.completed',
  'run.paused',
];

export function useChatEvents(chatId: string | null): void {
  const queryClient = useQueryClient();
  const { t } = useAppSettings();
  const { toast } = useToast();
  const setUsage = useLiveStore((state) => state.setUsage);
  const setSseConnected = useLiveStore((state) => state.setSseConnected);
  const appendLog = useLiveStore((state) => state.appendLog);
  const lastErrorLogAt = React.useRef(0);

  React.useEffect(() => {
    if (!chatId) return;
    let closed = false;
    const source = new EventSource(eventStreamUrl(chatId));

    const resync = () => {
      void queryClient.invalidateQueries({ queryKey: ['chat', chatId] });
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
    };

    source.onopen = () => {
      if (closed) return;
      setSseConnected(chatId, true);
      resync();
    };

    source.onerror = () => {
      if (closed) return;
      setSseConnected(chatId, false);
      const now = Date.now();
      if (now - lastErrorLogAt.current > 15_000) {
        lastErrorLogAt.current = now;
        appendLog({
          chatId,
          level: 'error',
          text: 'Event stream disconnected; reconnecting…',
        });
      }
    };

    const handlers: Array<[AgentStreamEvent['type'], (event: Event) => void]> = EVENT_TYPES.map(
      (type) => [
        type,
        (rawEvent: Event) => {
          if (closed) return;
          const messageEvent = rawEvent as MessageEvent<string>;
          let event: AgentStreamEvent;
          try {
            event = JSON.parse(messageEvent.data) as AgentStreamEvent;
          } catch {
            return;
          }
          queryClient.setQueryData<ChatDetailsDto>(['chat', chatId], (current) =>
            current ? applyAgentEvent(current, event) : current,
          );

          if (event.type === 'chat.status') {
            appendLog({
              chatId,
              level: event.status === 'error' ? 'error' : 'info',
              text: `Chat status: ${event.status}`,
            });
            if (event.status === 'idle' || event.status === 'error') {
              void queryClient.invalidateQueries({ queryKey: ['chat', chatId] });
            }
            void queryClient.invalidateQueries({ queryKey: ['chats'] });
          } else if (event.type === 'chat.compacted') {
            appendLog({
              chatId,
              level: 'info',
              text: `Conversation compacted (${event.compactedMessages} messages)`,
            });
            void queryClient.invalidateQueries({ queryKey: ['chat', chatId] });
            void queryClient.invalidateQueries({ queryKey: ['chats'] });
            void queryClient.invalidateQueries({ queryKey: ['usage'] });
          } else if (event.type === 'tool.updated') {
            appendLog({
              chatId,
              level: 'tool',
              text: `Tool ${event.toolCall.name}: ${event.toolCall.status}`,
            });
          } else if (event.type === 'tool.approval_required') {
            appendLog({
              chatId,
              level: 'tool',
              text: `Approval required: ${event.toolCall.name}`,
            });
          } else if (event.type === 'run.usage') {
            setUsage(chatId, event.usage);
            void queryClient.invalidateQueries({ queryKey: ['usage'] });
          } else if (event.type === 'run.error') {
            appendLog({ chatId, level: 'error', text: `${event.code}: ${event.message}` });
            toast({ title: t('chat.error'), description: event.message, variant: 'error' });
          } else if (event.type === 'run.paused') {
            appendLog({ chatId, level: 'info', text: `Run paused${event.code ? `: ${event.code}` : ''}` });
            resync();
          } else if (event.type === 'run.completed') {
            appendLog({ chatId, level: 'info', text: 'Run completed' });
            resync();
          } else if (event.type === 'message.completed' && event.message.status === 'error') {
            appendLog({
              chatId,
              level: 'error',
              text: event.message.errorMessage ?? 'Assistant message failed',
            });
          }
        },
      ],
    );

    for (const [type, handler] of handlers) source.addEventListener(type, handler);

    return () => {
      closed = true;
      setSseConnected(chatId, false);
      for (const [type, handler] of handlers) source.removeEventListener(type, handler);
      source.close();
    };
  }, [chatId, queryClient, setUsage, setSseConnected, appendLog, toast, t]);
}
