'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@rumecode/ui';
import type {
  SearchReplaceFailureDto,
  SearchReplaceResultDto,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { useEditorStore } from '@/store/editor';
import { useToast } from './toast';

function describeError(
  error: unknown,
  t: (key: MessageKey) => string,
): string {
  if (error instanceof ApiClientError) {
    const key = errorTranslationKey(error.code) as MessageKey;
    const base =
      key !== 'errors.generic'
        ? t(key)
        : error.message || t('errors.generic');
    return error.details ? `${base} ${error.details}` : base;
  }
  return error instanceof Error ? error.message : t('errors.generic');
}

function truncateForPreview(value: string): string {
  return value.length > 300 ? `${value.slice(0, 300)}…` : value;
}

export function SearchReplaceDialog({
  open,
  onOpenChange,
  projectId,
  pattern,
  replacement,
  regex,
  caseSensitive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  pattern: string;
  replacement: string;
  regex: boolean;
  caseSensitive: boolean;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [replacing, setReplacing] = React.useState(false);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<SearchReplaceResultDto | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setApplyError(null);
    setResult(null);
  }, [open, pattern, replacement, regex, caseSensitive]);

  const previewQuery = useQuery({
    queryKey: [
      'search-replace-preview',
      projectId,
      pattern,
      replacement,
      regex,
      caseSensitive,
    ],
    queryFn: () =>
      api.previewReplaceContent(projectId, {
        pattern,
        replacement,
        regex,
        caseSensitive,
      }),
    enabled: open && Boolean(projectId) && pattern.length > 0,
    retry: false,
  });

  const invalidateProjectQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['search-files', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['search-content', projectId] });
    void queryClient.invalidateQueries({
      queryKey: ['search-replace-preview', projectId],
    });
    void queryClient.invalidateQueries({ queryKey: ['mention-tree', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
  };

  const refreshOpenEditors = async (paths: string[]) => {
    if (paths.length === 0) return;
    const changed = new Set(paths);
    const openTabs = useEditorStore
      .getState()
      .tabs.filter((tab) => changed.has(tab.path));
    await Promise.all(
      openTabs.map(async (tab) => {
        const draft = useEditorStore.getState().drafts[tab.path];
        if (draft?.dirty) return;
        try {
          const file = await api.readFile(projectId, tab.path);
          if (!file.binary) {
            useEditorStore.getState().syncSavedContent(tab.path, file.content);
          }
        } catch {
          // The file query invalidation below retries the refresh.
        }
      }),
    );
  };

  const replaceAll = async () => {
    if (replacing || !previewQuery.data || previewQuery.data.fileCount === 0) return;
    setReplacing(true);
    setApplyError(null);
    setResult(null);
    try {
      const applied = await api.replaceContent(projectId, {
        pattern,
        replacement,
        regex,
        caseSensitive,
      });
      setResult(applied);
      invalidateProjectQueries();
      await refreshOpenEditors(applied.replacedPaths);
      if (applied.failures.length === 0 && !applied.truncated) {
        toast({
          title: t('searchReplace.applied'),
          description: t('searchReplace.appliedSummary', {
            files: applied.replacedFiles,
            matches: applied.replacements,
          }),
          variant: 'success',
        });
        onOpenChange(false);
      } else {
        toast({
          title:
            applied.replacedFiles > 0
              ? t('searchReplace.partial')
              : t('searchReplace.failed'),
          description: t('searchReplace.partialSummary', {
            files: applied.replacedFiles,
            matches: applied.replacements,
            failed: applied.failures.length,
          }),
          variant: applied.replacedFiles > 0 ? 'warning' : 'error',
        });
      }
    } catch (error) {
      setApplyError(describeError(error, t));
    } finally {
      setReplacing(false);
    }
  };

  const preview = previewQuery.data;
  const previewLoading = previewQuery.isFetching && !preview;
  const canReplace = Boolean(preview && preview.fileCount > 0) && !previewQuery.isFetching;
  const previewError = previewQuery.isError
    ? describeError(previewQuery.error, t)
    : null;
  const failures: SearchReplaceFailureDto[] = result?.failures ?? [];

  return (
    <Dialog open={open} onOpenChange={(next) => !replacing && onOpenChange(next)}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="size-4 text-accent" />
            {t('searchReplace.title')}
          </DialogTitle>
          <DialogDescription>{t('searchReplace.description')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            {preview
              ? t('searchReplace.matchCount', { count: preview.matchCount })
              : t('searchReplace.matchCount', { count: 0 })}
          </Badge>
          <Badge variant="outline">
            {preview
              ? t('searchReplace.fileCount', { count: preview.fileCount })
              : t('searchReplace.fileCount', { count: 0 })}
          </Badge>
        </div>

        <div className="max-h-[55vh] overflow-y-auto rounded-md border border-border bg-background">
          {previewLoading ? (
            <div className="flex items-center justify-center gap-2 px-3 py-10 text-[11px] text-muted">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('searchReplace.loadingPreview')}</span>
            </div>
          ) : previewError ? (
            <div className="flex items-start gap-1.5 px-3 py-5 text-[11px] leading-4 text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <div className="min-w-0">
                <p className="font-medium">{t('searchReplace.previewFailed')}</p>
                <p className="mt-0.5 break-words text-muted">{previewError}</p>
              </div>
            </div>
          ) : !preview || preview.fileCount === 0 ? (
            <p className="px-3 py-10 text-center text-[11px] text-muted">
              {t('searchReplace.noMatches')}
            </p>
          ) : (
            <div>
              {preview.files.map((file) => (
                <div
                  key={file.path}
                  className="border-b border-border last:border-b-0"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
                    <span className="min-w-0 truncate font-mono text-[11px] font-medium text-foreground">
                      {file.path}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted">
                      {t('searchReplace.fileMatches', { count: file.matchCount })}
                    </span>
                  </div>
                  {file.lines.length > 0 ? (
                    <div className="divide-y divide-border">
                      {file.lines.map((line) => (
                        <div key={line.line} className="px-3 py-1.5">
                          <p className="mb-1 font-mono text-[10px] text-muted">
                            {line.line}
                          </p>
                          <div className="flex items-start gap-2 rounded bg-destructive/10 px-2 py-1">
                            <span className="shrink-0 font-mono text-[11px] text-destructive">
                              -
                            </span>
                            <code className="min-w-0 whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-foreground">
                              {truncateForPreview(line.before)}
                            </code>
                          </div>
                          <div className="mt-1 flex items-start gap-2 rounded bg-success/10 px-2 py-1">
                            <span className="shrink-0 font-mono text-[11px] text-success">
                              +
                            </span>
                            <code className="min-w-0 whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-foreground">
                              {truncateForPreview(line.after)}
                            </code>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {preview.truncated ? (
                <p className="border-t border-border px-3 py-2 text-[10px] leading-4 text-muted">
                  {t('searchReplace.previewTruncated')}
                </p>
              ) : null}
            </div>
          )}
        </div>

        {failures.length > 0 || result?.truncated ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {result && result.replacedFiles > 0
                    ? t('searchReplace.partial')
                    : t('searchReplace.failed')}
                </p>
                {result ? (
                  <p className="mt-0.5 text-muted">
                    {t('searchReplace.partialSummary', {
                      files: result.replacedFiles,
                      matches: result.replacements,
                      failed: result.failures.length,
                    })}
                  </p>
                ) : null}
                {result?.truncated ? (
                  <p className="mt-1 text-warning">
                    {t('searchReplace.resultTruncated')}
                  </p>
                ) : null}
                {failures.length > 0 ? (
                  <div className="mt-1.5">
                    <p className="text-[10px] font-medium text-muted">
                      {t('searchReplace.failureListTitle')}
                    </p>
                    <ul className="mt-1 space-y-1">
                      {failures.map((failure) => (
                        <li key={failure.path} className="break-words font-mono text-[10px]">
                          {failure.path}: {failure.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {applyError ? (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium">{t('searchReplace.applyFailed')}</p>
              <p className="mt-0.5 break-words text-muted">{applyError}</p>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={replacing}
          >
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void replaceAll()} disabled={replacing || !canReplace}>
            {replacing ? <Loader2 className="animate-spin" /> : null}
            {replacing ? t('searchReplace.replacing') : t('searchReplace.replace')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
