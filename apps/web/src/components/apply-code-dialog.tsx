'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileText, Loader2 } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api, ApiClientError } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { buildPreviewDiff } from '@/lib/text-diff';
import { useEditorStore } from '@/store/editor';
import { useToast } from './toast';

const MAX_EXISTING_FILES = 100;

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

function isNotFoundError(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    (error.status === 404 || error.code === 'NOT_FOUND')
  );
}

export function ApplyCodeDialog({
  open,
  onOpenChange,
  projectId,
  code,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  code: string;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedPath, setSelectedPath] = React.useState('');
  const [newPath, setNewPath] = React.useState('');
  const [existingContent, setExistingContent] = React.useState<string | null>(null);
  const [exists, setExists] = React.useState(false);
  const [loadedPath, setLoadedPath] = React.useState<string | null>(null);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const [applying, setApplying] = React.useState(false);

  const targetPath = (newPath.trim() || selectedPath).trim();
  const debouncedTarget = useDebouncedValue(targetPath, 250);
  const currentTargetRef = React.useRef(targetPath);
  currentTargetRef.current = targetPath;

  const filesQuery = useQuery({
    queryKey: ['apply-code-files', projectId],
    queryFn: () =>
      api.searchFiles(projectId, { pattern: '*', maxResults: MAX_EXISTING_FILES }),
    enabled: open && Boolean(projectId),
    staleTime: 15_000,
    retry: 1,
  });
  const existingFiles = React.useMemo(
    () =>
      (filesQuery.data?.matches ?? [])
        .filter((match) => match.type === 'file')
        .map((match) => match.path),
    [filesQuery.data],
  );

  React.useEffect(() => {
    setApplyError(null);
    setPreviewError(null);
    setExistingContent(null);
    setExists(false);
    setLoadedPath(null);
  }, [targetPath]);

  React.useEffect(() => {
    if (!debouncedTarget) return;
    if (currentTargetRef.current !== debouncedTarget) return;
    let cancelled = false;
    setPreviewError(null);
    api
      .readFile(projectId, debouncedTarget)
      .then((result) => {
        if (cancelled || currentTargetRef.current !== debouncedTarget) return;
        setLoadedPath(debouncedTarget);
        setExists(true);
        if (result.binary) {
          setExistingContent(null);
          setPreviewError(t('applyCode.errorBinary'));
          return;
        }
        setExistingContent(result.content);
      })
      .catch((error) => {
        if (cancelled || currentTargetRef.current !== debouncedTarget) return;
        setLoadedPath(debouncedTarget);
        if (isNotFoundError(error)) {
          setExists(false);
          setExistingContent('');
          return;
        }
        setExists(false);
        setExistingContent(null);
        setPreviewError(describeError(error, t));
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedTarget, projectId, t]);

  const previewLoading = Boolean(targetPath) && loadedPath !== targetPath;
  const previewReady =
    Boolean(targetPath) &&
    loadedPath === targetPath &&
    existingContent !== null &&
    previewError === null;
  const previewDiff = React.useMemo(
    () =>
      previewReady && existingContent !== null
        ? buildPreviewDiff(existingContent, code)
        : null,
    [code, existingContent, previewReady],
  );

  const apply = async () => {
    if (!previewReady || applying || !targetPath) return;
    setApplying(true);
    setApplyError(null);
    try {
      const result = await api.writeFile(projectId, targetPath, code);
      const savedPath = result.path || targetPath;
      useEditorStore.getState().syncSavedContent(savedPath, code);
      void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId, savedPath] });
      void queryClient.invalidateQueries({ queryKey: ['search-files', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['search-content', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['mention-tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
      toast({
        title: t('applyCode.applied'),
        description: savedPath,
        variant: 'success',
      });
      onOpenChange(false);
    } catch (error) {
      setApplyError(describeError(error, t));
    } finally {
      setApplying(false);
    }
  };

  const applyDisabled = applying || !previewReady;

  return (
    <Dialog open={open} onOpenChange={(next) => !applying && onOpenChange(next)}>
      <DialogContent className="max-w-[640px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="size-4 text-accent" />
            {t('applyCode.title')}
          </DialogTitle>
          <DialogDescription>{t('applyCode.description')}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="grid gap-1">
            <Label htmlFor="apply-code-existing" className="text-[11px]">
              {t('applyCode.existingFile')}
            </Label>
            <Select
              id="apply-code-existing"
              className="h-8"
              value={selectedPath}
              onChange={(event) => {
                setSelectedPath(event.target.value);
                setNewPath('');
              }}
              disabled={applying}
            >
              <option value="">{t('applyCode.chooseFile')}</option>
              {existingFiles.map((filePath) => (
                <option key={filePath} value={filePath}>
                  {filePath}
                </option>
              ))}
            </Select>
            {filesQuery.isError ? (
              <p className="text-[10px] text-warning">{t('applyCode.filesLoadFailed')}</p>
            ) : filesQuery.data?.truncated || existingFiles.length >= MAX_EXISTING_FILES ? (
              <p className="text-[10px] text-muted">{t('applyCode.filesTruncated')}</p>
            ) : null}
          </div>
          <div className="grid gap-1">
            <Label htmlFor="apply-code-new-path" className="text-[11px]">
              {t('applyCode.newPath')}
            </Label>
            <Input
              id="apply-code-new-path"
              className="h-8 font-mono text-xs"
              value={newPath}
              onChange={(event) => {
                setNewPath(event.target.value);
                if (event.target.value) setSelectedPath('');
              }}
              placeholder={t('applyCode.newPathPlaceholder')}
              disabled={applying}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-md border border-border bg-background">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-muted">{t('applyCode.targetPath')}</p>
              <p className="truncate font-mono text-[11px] text-foreground">
                {targetPath || '—'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {loadedPath === targetPath && !exists && !previewError && targetPath ? (
                <Badge variant="outline">{t('applyCode.newFile')}</Badge>
              ) : null}
              {previewDiff ? (
                <span className="font-mono text-[10px]">
                  <span className="text-success">+{previewDiff.additions}</span>{' '}
                  <span className="text-destructive">-{previewDiff.deletions}</span>
                </span>
              ) : null}
            </div>
          </div>

          <div className="max-h-72 overflow-auto py-1">
            {!targetPath ? (
              <p className="px-3 py-8 text-center text-[11px] text-muted">
                {t('applyCode.empty')}
              </p>
            ) : previewLoading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-8 text-[11px] text-muted">
                <Loader2 className="size-3.5 animate-spin" />
                <span>{t('applyCode.loading')}</span>
              </div>
            ) : previewError ? (
              <div className="flex items-start gap-1.5 px-3 py-4 text-[11px] leading-4 text-destructive">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-words">{previewError}</span>
              </div>
            ) : previewDiff && previewDiff.lines.length === 0 ? (
              <p className="px-3 py-8 text-center text-[11px] text-muted">
                {t('applyCode.noChanges')}
              </p>
            ) : previewDiff ? (
              <>
                {previewDiff.lines.map((line, index) => (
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
                    {line.kind === 'add'
                      ? '+'
                      : line.kind === 'del'
                        ? '-'
                        : line.kind === 'same'
                          ? ' '
                          : ''}
                    {line.text}
                  </span>
                ))}
                {previewDiff.truncated ? (
                  <p className="border-t border-border px-3 py-1.5 text-[10px] text-muted">
                    {t('applyCode.truncated')}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {applyError ? (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium">{t('applyCode.applyFailed')}</p>
              <p className="mt-0.5 break-words text-muted">{applyError}</p>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={applying}
          >
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void apply()} disabled={applyDisabled}>
            {applying ? <Loader2 className="animate-spin" /> : null}
            {applying ? t('applyCode.applying') : t('common.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
