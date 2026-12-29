'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { formatCost, formatDateTime, formatDuration, formatNumber } from '@/lib/format';

const STATUS_KEYS: Record<string, MessageKey> = {
  idle: 'status.idle',
  queued: 'status.queued',
  running: 'status.running',
  paused: 'status.paused',
  awaiting_approval: 'status.awaiting_approval',
  error: 'status.error',
  completed: 'status.completed',
  cancelled: 'status.cancelled',
};

export function AgentRunsDialog({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}) {
  const { t, locale, settings } = useAppSettings();
  const runsQuery = useQuery({
    queryKey: ['project-agent-runs', projectId],
    queryFn: () => api.listAgentRuns(projectId),
    enabled: open && Boolean(projectId),
    staleTime: 10_000,
  });
  const runs = runsQuery.data?.runs ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t('agentHistory.title')}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="ml-auto size-7"
              onClick={() => void runsQuery.refetch()}
              aria-label={t('common.refresh')}
            >
              <RefreshCw className={runsQuery.isFetching ? 'animate-spin' : ''} />
            </Button>
          </DialogTitle>
          <DialogDescription>{t('agentHistory.description')}</DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-auto rounded-md border border-border bg-background">
          {runsQuery.isLoading ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : runsQuery.isError ? (
            <div className="flex items-start gap-2 p-3 text-[11px] text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span className="break-words">
                {t('agentHistory.loadFailed')}
                {runsQuery.error instanceof Error ? ` ${runsQuery.error.message}` : ''}
              </span>
            </div>
          ) : runs.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-muted">
              {t('agentHistory.empty')}
            </p>
          ) : (
            <table className="w-full min-w-[640px] text-left text-[11px]">
              <thead className="sticky top-0 bg-surface text-muted">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 font-medium">{t('agentHistory.started')}</th>
                  <th className="px-2 py-2 font-medium">{t('agentHistory.status')}</th>
                  <th className="px-2 py-2 font-medium">{t('agentHistory.model')}</th>
                  <th className="px-2 py-2 text-right font-medium">
                    {t('agentHistory.duration')}
                  </th>
                  <th className="px-2 py-2 text-right font-medium">{t('agentHistory.cost')}</th>
                  <th className="px-2 py-2 text-right font-medium">
                    {t('agentHistory.toolCalls')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id} className="border-b border-border last:border-b-0">
                    <td className="px-3 py-2 align-top">
                      <p className="whitespace-nowrap text-foreground">
                        {formatDateTime(
                          run.startedAt,
                          locale,
                          settings.timezone,
                          settings.dateFormat,
                        )}
                      </p>
                      <p className="max-w-[160px] truncate text-[10px] text-muted">
                        {run.chatTitle}
                      </p>
                    </td>
                    <td className="px-2 py-2 align-top">
                      <Badge
                        variant={
                          run.status === 'completed'
                            ? 'success'
                            : run.status === 'error'
                              ? 'destructive'
                              : run.status === 'running'
                                ? 'default'
                                : 'outline'
                        }
                        title={run.errorMessage ?? undefined}
                      >
                        {STATUS_KEYS[run.status] ? t(STATUS_KEYS[run.status]!) : run.status}
                      </Badge>
                      {run.errorCode ? (
                        <p className="mt-1 font-mono text-[9px] text-destructive">{run.errorCode}</p>
                      ) : null}
                    </td>
                    <td className="max-w-[150px] truncate px-2 py-2 align-top text-muted">
                      {run.modelName ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right align-top text-muted">
                      {formatDuration(run.durationMs)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right align-top text-muted">
                      {formatCost(run.costUsd, locale)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right align-top text-muted">
                      {formatNumber(run.toolCallCount, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
