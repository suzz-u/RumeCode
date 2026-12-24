'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GitCompare, RefreshCw } from 'lucide-react';
import { Button, Skeleton, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { useUiStore } from '@/store/ui';

export function DiffPanel() {
  const { t } = useAppSettings();
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const [staged, setStaged] = React.useState(false);

  const statusQuery = useQuery({
    queryKey: ['git', projectId, 'status'],
    queryFn: () => api.gitStatus(projectId!),
    enabled: Boolean(projectId),
  });
  const diffQuery = useQuery({
    queryKey: ['git', projectId, 'diff', staged],
    queryFn: () => api.gitDiff(projectId!, { staged }),
    enabled: Boolean(projectId) && Boolean(statusQuery.data?.isRepo),
  });

  if (!projectId) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center text-xs text-muted">
        {t('panels.noProject')}
      </div>
    );
  }
  if (statusQuery.isLoading) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!statusQuery.data?.isRepo) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <GitCompare className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('git.noRepo')}</p>
      </div>
    );
  }

  const diffText = diffQuery.data?.diff ?? '';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-2.5">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={staged ? 'ghost' : 'secondary'}
            className="h-6 px-2 text-[10px]"
            onClick={() => setStaged(false)}
          >
            {t('editor.unstaged')}
          </Button>
          <Button
            size="sm"
            variant={staged ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[10px]"
            onClick={() => setStaged(true)}
          >
            {t('editor.staged')}
          </Button>
        </div>
        <Tooltip content={t('git.refresh')}>
          <Button
            size="icon-sm"
            variant="ghost"
            className="size-6"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: ['git', projectId, 'diff'] })
            }
            aria-label={t('git.refresh')}
          >
            <RefreshCw />
          </Button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-background py-1">
        {diffQuery.isLoading ? (
          <div className="space-y-1 p-3">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <Skeleton key={item} className="h-4 w-full" />
            ))}
          </div>
        ) : null}
        {diffQuery.isError ? (
          <div className="m-3 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
            {t('errors.gitFailed')}
          </div>
        ) : null}
        {!diffQuery.isLoading && !diffQuery.isError && !diffText ? (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <GitCompare className="mb-2 size-5 text-muted" />
            <p className="text-xs text-muted">{t('editor.noDiff')}</p>
          </div>
        ) : null}
        {diffText ? (
          <pre className="min-w-max font-mono text-[11px] leading-5">
            {diffText.split('\n').map((line, index) => {
              const className = line.startsWith('+') && !line.startsWith('+++')
                ? 'diff-line diff-line-add'
                : line.startsWith('-') && !line.startsWith('---')
                  ? 'diff-line diff-line-del'
                  : line.startsWith('@@')
                    ? 'diff-line diff-line-hunk'
                    : 'diff-line';
              return (
                <span key={`${index}:${line.slice(0, 20)}`} className={className}>
                  {line || ' '}
                  {'\n'}
                </span>
              );
            })}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
