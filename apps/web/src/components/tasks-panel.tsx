'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListChecks } from 'lucide-react';
import { Badge, Skeleton } from '@rumecode/ui';
import type { TaskDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { useUiStore } from '@/store/ui';

const TASK_STATUS_KEYS = {
  pending: 'chat.task.pending',
  in_progress: 'chat.task.in_progress',
  completed: 'chat.task.completed',
  blocked: 'chat.task.blocked',
} as const;

function statusVariant(status: TaskDto['status']): 'neutral' | 'default' | 'success' | 'warning' {
  if (status === 'completed') return 'success';
  if (status === 'in_progress') return 'default';
  if (status === 'blocked') return 'warning';
  return 'neutral';
}

export function TasksPanel() {
  const { t } = useAppSettings();
  const chatId = useUiStore((state) => state.activeChatId);
  const chatQuery = useQuery({
    queryKey: ['chat', chatId],
    queryFn: () => api.getChat(chatId!),
    enabled: Boolean(chatId),
  });

  if (!chatId) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center text-xs text-muted">
        {t('chat.noTasks')}
      </div>
    );
  }
  if (chatQuery.isLoading) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
      </div>
    );
  }
  const tasks = chatQuery.data?.tasks ?? [];
  if (tasks.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <ListChecks className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('chat.noTasks')}</p>
      </div>
    );
  }
  return (
    <div className="h-full overflow-y-auto p-2.5">
      <div className="space-y-1.5">
        {tasks.map((task) => (
          <div key={task.id} className="rounded-md border border-border bg-background p-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-xs font-medium text-foreground">{task.title}</p>
              <Badge variant={statusVariant(task.status)}>
                {t(TASK_STATUS_KEYS[task.status])}
              </Badge>
            </div>
            {task.description ? (
              <p className="mt-1 whitespace-pre-wrap text-[11px] leading-5 text-muted">
                {task.description}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
