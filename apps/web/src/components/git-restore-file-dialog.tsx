'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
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
import type { GitCommitDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { buildPreviewDiff } from '@/lib/text-diff';
import { useEditorStore } from '@/store/editor';
import { describeApiError } from './provider-form-dialog';
import { useToast } from './toast';

export function GitRestoreFileDialog({
  open,
  onOpenChange,
  projectId,
  commit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  commit: GitCommitDto | null;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const filesQuery = useQuery({
    queryKey: ['git-commit-files', projectId, commit?.hash],
    queryFn: () => api.gitCommitFiles(projectId, commit!.hash),
    enabled: open && Boolean(commit),
    staleTime: 30_000,
  });

  React.useEffect(() => {
    if (!open) return;
    setSelectedPath(null);
    setError(null);
    setRestoring(false);
  }, [open, commit?.hash]);

  const files = filesQuery.data?.files ?? [];
  const activePath = selectedPath ?? files.find((file) => file.change !== 'D')?.path ?? null;
  const activeFile = files.find((file) => file.path === activePath) ?? null;

  const commitFileQuery = useQuery({
    queryKey: ['git-commit-file', projectId, commit?.hash, activePath],
    queryFn: () => api.gitReadCommitFile(projectId, commit!.hash, activePath!),
    enabled: open && Boolean(commit && activePath),
    staleTime: 30_000,
    retry: false,
  });
  const currentFileQuery = useQuery({
    queryKey: ['git-current-file-for-restore', projectId, activePath],
    queryFn: async () => {
      try {
        return await api.readFile(projectId, activePath!);
      } catch (caught) {
        if (caught instanceof ApiClientError && (caught.status === 404 || caught.code === 'NOT_FOUND')) {
          return null;
        }
        throw caught;
      }
    },
    enabled: open && Boolean(activePath),
    staleTime: 0,
    retry: false,
  });

  const currentContent =
    currentFileQuery.data === null ? '' : (currentFileQuery.data?.content ?? null);
  const commitContent = commitFileQuery.data?.binary ? null : (commitFileQuery.data?.content ?? null);
  const previewDiff = React.useMemo(
    () =>
      currentContent !== null && commitContent !== null
        ? buildPreviewDiff(currentContent, commitContent)
        : null,
    [commitContent, currentContent],
  );
  const loadingPreview = commitFileQuery.isLoading || currentFileQuery.isLoading;
  const previewError =
    commitFileQuery.isError || currentFileQuery.isError
      ? describeApiError(commitFileQuery.error ?? currentFileQuery.error, t)
      : commitFileQuery.data?.binary
        ? t('git.commitFileBinary')
        : null;
  const canRestore =
    Boolean(activePath && commitFileQuery.data && !commitFileQuery.data.binary && !loadingPreview && !previewError) &&
    !restoring;

  const restore = async () => {
    if (!commit || !activePath || !canRestore) return;
    setRestoring(true);
    setError(null);
    try {
      const result = await api.gitRestoreFile(projectId, commit.hash, activePath);
      useEditorStore.getState().syncSavedContent(result.path, result.content);
      void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId, result.path] });
      void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
      toast({
        title: t('git.restoreFileSuccess'),
        description: result.path,
        variant: 'success',
      });
      onOpenChange(false);
    } catch (caught) {
      setError(describeApiError(caught, t));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !restoring && onOpenChange(next)}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="size-4 text-accent" />
            {t('git.restoreFileTitle')}
          </DialogTitle>
          <DialogDescription>
            {commit ? `${commit.hash.slice(0, 7)} · ${commit.subject}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-[18rem] gap-2 sm:grid-cols-[220px_1fr]">
          <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-background">
            {filesQuery.isLoading ? (
              <div className="space-y-1.5 p-2">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-full" />
              </div>
            ) : filesQuery.isError ? (
              <p className="p-3 text-[11px] text-destructive">
                {describeApiError(filesQuery.error, t)}
              </p>
            ) : files.length === 0 ? (
              <p className="p-3 text-center text-[11px] text-muted">
                {t('git.restoreFileNoFiles')}
              </p>
            ) : (
              files.map((file) => (
                <button
                  key={`${file.change}:${file.path}`}
                  type="button"
                  onClick={() => {
                    setSelectedPath(file.path);
                    setError(null);
                  }}
                  className={`flex w-full items-center gap-1.5 border-b border-border px-2 py-1.5 text-left last:border-b-0 ${
                    activePath === file.path ? 'bg-hover text-foreground' : 'text-muted hover:bg-hover/50'
                  }`}
                  title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                >
                  <Badge variant="outline">{file.change}</Badge>
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px]">
                    {file.path}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="min-w-0 overflow-hidden rounded-md border border-border bg-background">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <p className="min-w-0 truncate font-mono text-[11px] text-foreground">
                {activePath ?? '—'}
              </p>
              {previewDiff ? (
                <span className="shrink-0 font-mono text-[10px]">
                  <span className="text-success">+{previewDiff.additions}</span>{' '}
                  <span className="text-destructive">-{previewDiff.deletions}</span>
                </span>
              ) : null}
            </div>
            <div className="max-h-64 overflow-auto py-1">
              {!activePath ? (
                <p className="px-3 py-8 text-center text-[11px] text-muted">
                  {t('git.restoreFileSelect')}
                </p>
              ) : loadingPreview ? (
                <div className="flex items-center justify-center gap-2 px-3 py-8 text-[11px] text-muted">
                  <Loader2 className="size-3.5 animate-spin" />
                  {t('common.loading')}
                </div>
              ) : previewError ? (
                <div className="flex items-start gap-1.5 px-3 py-4 text-[11px] leading-4 text-destructive">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{previewError}</span>
                </div>
              ) : previewDiff && previewDiff.lines.length === 0 ? (
                <p className="px-3 py-8 text-center text-[11px] text-muted">
                  {t('git.restoreFileNoChanges')}
                </p>
              ) : previewDiff ? (
                previewDiff.lines.map((line, index) => (
                  <span
                    key={`${index}-${line.kind}`}
                    className={`diff-line ${
                      line.kind === 'add'
                        ? 'diff-line-add'
                        : line.kind === 'del'
                          ? 'diff-line-del'
                          : line.kind === 'gap'
                            ? 'diff-line-hunk'
                            : ''
                    }`}
                  >
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : line.kind === 'same' ? ' ' : ''}
                    {line.text}
                  </span>
                ))
              ) : null}
            </div>
          </div>
        </div>

        {error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={restoring}
          >
            {t('common.cancel')}
          </Button>
          <Button type="button" onClick={() => void restore()} disabled={!canRestore}>
            {restoring ? <Loader2 className="animate-spin" /> : null}
            {t('git.restore')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
