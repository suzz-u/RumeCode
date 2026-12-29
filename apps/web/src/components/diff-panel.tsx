'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, GitCompare, RefreshCw } from 'lucide-react';
import { Button, Skeleton, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { parseDiffFiles, type DiffFileStatus } from '@/lib/diff-parser';
import { useUiStore } from '@/store/ui';

const DIFF_STATUS_CLASSES: Record<DiffFileStatus, string> = {
  A: 'border-success/30 bg-success/10 text-success',
  M: 'border-warning/30 bg-warning/10 text-warning',
  D: 'border-destructive/30 bg-destructive/10 text-destructive',
  R: 'border-accent/30 bg-accent/10 text-accent',
};

function diffLineClassName(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'diff-line diff-line-add';
  if (line.startsWith('-') && !line.startsWith('---')) return 'diff-line diff-line-del';
  if (line.startsWith('@@')) return 'diff-line diff-line-hunk';
  return 'diff-line';
}

export function DiffPanel() {
  const { t } = useAppSettings();
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const [staged, setStaged] = React.useState(false);
  const [selectedFileId, setSelectedFileId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSelectedFileId(null);
  }, [staged, projectId]);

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
  const hasDiff = diffText.trim().length > 0;
  const truncated = diffQuery.data?.truncated ?? false;
  const sections = parseDiffFiles(diffText);
  const selectedSection =
    sections.find((section) => section.id === selectedFileId) ?? sections[0] ?? null;
  const rawLines = diffText.split('\n');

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

      {truncated ? (
        <div className="flex shrink-0 items-start gap-1.5 border-b border-warning/25 bg-warning/5 px-2.5 py-1.5 text-[10px] leading-4 text-warning">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>{t('editor.diffTruncated')}</span>
        </div>
      ) : null}

      {sections.length > 0 ? (
        <div
          className="max-h-40 shrink-0 overflow-y-auto border-b border-border bg-surface/60 p-1"
          aria-label={t('editor.diffFiles')}
        >
          {sections.map((section) => {
            const selected = selectedSection?.id === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setSelectedFileId(section.id)}
                title={section.oldPath ? `${section.oldPath} → ${section.path}` : section.path}
                className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left transition-colors ${
                  selected
                    ? 'bg-hover text-foreground'
                    : 'text-muted hover:bg-hover/60 hover:text-foreground'
                }`}
              >
                <span
                  className={`inline-flex size-4 shrink-0 items-center justify-center rounded border font-mono text-[10px] font-semibold ${DIFF_STATUS_CLASSES[section.status]}`}
                >
                  {section.status}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[10px]">
                  {section.path}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-success">
                  +{section.additions}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-destructive">
                  -{section.deletions}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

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
        {!diffQuery.isLoading && !diffQuery.isError && !hasDiff ? (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <GitCompare className="mb-2 size-5 text-muted" />
            <p className="text-xs text-muted">{t('editor.noDiff')}</p>
          </div>
        ) : null}
        {hasDiff ? (
          <pre className="min-w-max font-mono text-[11px] leading-5">
            {(selectedSection ? selectedSection.lines : rawLines).map((line, index) => (
              <span
                key={`${index}:${line.slice(0, 20)}`}
                className={diffLineClassName(line)}
              >
                {line || ' '}
                {'\n'}
              </span>
            ))}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
