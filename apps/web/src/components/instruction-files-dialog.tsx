'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Info, Loader2, RefreshCw } from 'lucide-react';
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
  Textarea,
} from '@rumecode/ui';
import {
  LIMITS,
  PROJECT_INSTRUCTION_FILE_PATHS,
  type ProjectInstructionFilePath,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { useToast } from './toast';

interface InstructionFileState {
  exists: boolean;
  content: string;
  savedContent: string;
}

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

export function InstructionFilesDialog({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activePath, setActivePath] = React.useState<ProjectInstructionFilePath>(
    PROJECT_INSTRUCTION_FILE_PATHS[0],
  );
  const [files, setFiles] = React.useState<
    Partial<Record<ProjectInstructionFilePath, InstructionFileState>>
  >({});
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [reloadNonce, setReloadNonce] = React.useState(0);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setActivePath(PROJECT_INSTRUCTION_FILE_PATHS[0]);
    setSaveError(null);
    setLoadError(null);
    setLoading(true);
    void api
      .getInstructionFiles(projectId)
      .then((result) => {
        if (cancelled) return;
        const next: Partial<Record<ProjectInstructionFilePath, InstructionFileState>> = {};
        for (const filePath of PROJECT_INSTRUCTION_FILE_PATHS) {
          const file = result.files.find((entry) => entry.path === filePath);
          const content = file?.content ?? '';
          next[filePath] = {
            exists: file?.exists ?? false,
            content,
            savedContent: content,
          };
        }
        setFiles(next);
      })
      .catch((error) => {
        if (cancelled) return;
        setFiles({});
        setLoadError(describeError(error, t));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, reloadNonce, t]);

  const activeFile = files[activePath];
  const dirty = Boolean(activeFile && activeFile.content !== activeFile.savedContent);
  const canSave = Boolean(activeFile && (dirty || !activeFile.exists));

  const updateContent = (value: string) => {
    setSaveError(null);
    setFiles((current) => {
      const existing = current[activePath];
      if (!existing) return current;
      return {
        ...current,
        [activePath]: { ...existing, content: value },
      };
    });
  };

  const save = async () => {
    if (!activeFile || (!dirty && activeFile.exists) || saving) return;
    setSaveError(null);
    const content = activeFile.content;
    if (content.includes('\0')) {
      setSaveError(t('instructionFiles.errorNullByte'));
      return;
    }
    if (
      content.length > LIMITS.fileWriteBytes ||
      new TextEncoder().encode(content).length > LIMITS.fileWriteBytes
    ) {
      setSaveError(t('instructionFiles.errorTooLarge'));
      return;
    }
    setSaving(true);
    try {
      const result = await api.updateInstructionFile(projectId, {
        path: activePath,
        content,
      });
      setFiles((current) => ({
        ...current,
        [activePath]: {
          exists: true,
          content: result.file.content,
          savedContent: result.file.content,
        },
      }));
      void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
      toast({ title: t('instructionFiles.saved'), variant: 'success' });
    } catch (error) {
      setSaveError(describeError(error, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{t('instructionFiles.title')}</DialogTitle>
          <DialogDescription>{t('instructionFiles.description')}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div
            role="tablist"
            aria-label={t('instructionFiles.title')}
            className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-sidebar p-1"
          >
            {PROJECT_INSTRUCTION_FILE_PATHS.map((filePath) => {
              const state = files[filePath];
              const isDirty = Boolean(
                state && state.content !== state.savedContent,
              );
              const active = activePath === filePath;
              return (
                <button
                  key={filePath}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={loading || saving}
                  onClick={() => {
                    setActivePath(filePath);
                    setSaveError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    active
                      ? 'bg-hover text-foreground'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  {filePath}
                  {isDirty ? (
                    <span
                      className="size-1.5 rounded-full bg-accent"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="space-y-2 py-1">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-56 w-full" />
            </div>
          ) : loadError ? (
            <div className="flex items-start justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-[11px] text-destructive">
              <div className="flex min-w-0 items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <div className="min-w-0">
                  <p>{t('instructionFiles.loadFailed')}</p>
                  <p className="mt-0.5 break-words text-muted">{loadError}</p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-6 shrink-0 px-2 text-[10px]"
                onClick={() => setReloadNonce((current) => current + 1)}
              >
                <RefreshCw className="size-3" />
                {t('common.retry')}
              </Button>
            </div>
          ) : activeFile ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-muted">{activePath}</span>
                {!activeFile.exists ? (
                  <Badge variant="outline">{t('instructionFiles.newFile')}</Badge>
                ) : null}
              </div>
              <Textarea
                aria-label={t('instructionFiles.editorLabel', { path: activePath })}
                value={activeFile.content}
                onChange={(event) => updateContent(event.target.value)}
                placeholder={t('instructionFiles.placeholder')}
                spellCheck={false}
                disabled={saving}
                className="min-h-64 resize-y font-mono text-xs leading-5"
                autoFocus
              />
              <div className="flex items-start gap-1.5 rounded-md border border-border bg-background px-2.5 py-2 text-[11px] leading-4 text-muted">
                <Info className="mt-0.5 size-3.5 shrink-0 text-accent" />
                <span>{t('instructionFiles.note')}</span>
              </div>
              {saveError ? (
                <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{saveError}</span>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t('common.cancel')}
          </Button>
          <Button
            onClick={() => void save()}
            disabled={loading || saving || !canSave}
          >
            {saving ? <Loader2 className="animate-spin" /> : null}
            {saving ? t('app.saving') : t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
