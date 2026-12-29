'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  CircleDot,
  Download,
  GitBranch,
  GitCommit,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Textarea,
  Tooltip,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import type { GitBranchDto, GitChangeDto, GitCommitDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { GitRestoreFileDialog } from './git-restore-file-dialog';
import { TextPromptDialog } from './text-prompt-dialog';

export function GitPanel() {
  const { t, locale, settings } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [generatingMessage, setGeneratingMessage] = React.useState(false);
  const [pushing, setPushing] = React.useState(false);
  const [pushOpen, setPushOpen] = React.useState(false);
  const [pulling, setPulling] = React.useState(false);
  const [pullOpen, setPullOpen] = React.useState(false);
  const [createBranchOpen, setCreateBranchOpen] = React.useState(false);
  const [deleteBranchTarget, setDeleteBranchTarget] = React.useState<string | null>(null);
  const [restoreCommit, setRestoreCommit] = React.useState<GitCommitDto | null>(null);

  const statusQuery = useQuery({
    queryKey: ['git', projectId, 'status'],
    queryFn: () => api.gitStatus(projectId!),
    enabled: Boolean(projectId),
  });
  const isRepo = statusQuery.data?.isRepo ?? false;
  const branchesQuery = useQuery({
    queryKey: ['git', projectId, 'branches'],
    queryFn: () => api.gitBranches(projectId!),
    enabled: Boolean(projectId) && isRepo,
  });
  const logQuery = useQuery({
    queryKey: ['git', projectId, 'log', 10],
    queryFn: () => api.gitLog(projectId!, { limit: 10 }),
    enabled: Boolean(projectId) && isRepo,
  });

  const invalidate = React.useCallback(() => {
    if (!projectId) return;
    void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
  }, [projectId, queryClient]);

  if (!projectId) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-4 text-center">
        <GitBranch className="mb-2 size-5 text-muted" />
        <p className="text-xs font-medium text-foreground">{t('panels.noProject')}</p>
      </div>
    );
  }

  const runAction = async (action: () => Promise<void>, successTitle?: string) => {
    setBusy(true);
    try {
      await action();
      invalidate();
      if (successTitle) toast({ title: successTitle, variant: 'success' });
    } catch (error) {
      toast({
        title: t('errors.gitFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const generateMessage = async () => {
    if (!projectId) return;
    setGeneratingMessage(true);
    try {
      const result = await api.generateCommitMessage(projectId);
      setMessage(result.message);
    } catch (error) {
      let description = error instanceof Error ? error.message : undefined;
      if (error instanceof ApiClientError) {
        const key = errorTranslationKey(error.code) as MessageKey;
        if (key !== 'errors.generic') description = t(key);
        if (error.details) {
          description = description ? `${description} ${error.details}` : error.details;
        }
      }
      toast({
        title: t('git.generateMessageFailed'),
        description,
        variant: 'error',
      });
    } finally {
      setGeneratingMessage(false);
    }
  };

  const changes = statusQuery.data?.changes ?? [];
  const staged = changes.filter((change) => change.staged);
  const unstaged = changes.filter((change) => change.unstaged || change.untracked);
  const currentBranch = statusQuery.data?.branch ?? null;
  const branches = branchesQuery.data?.branches ?? [];
  const deletableBranches = branches.filter((branch) => !branch.current);
  const unpushed = statusQuery.data?.unpushed ?? 0;
  const behind = statusQuery.data?.behind ?? 0;
  const canPush = Boolean(
    statusQuery.data?.isRepo &&
      statusQuery.data?.branch &&
      !statusQuery.data?.detached &&
      !statusQuery.data?.initial &&
      unpushed > 0,
  );
  const canPull = Boolean(
    statusQuery.data?.isRepo &&
      statusQuery.data?.branch &&
      !statusQuery.data?.detached &&
      !statusQuery.data?.initial &&
      statusQuery.data?.upstream &&
      behind > 0,
  );
  const pushUpstream =
    statusQuery.data?.upstream ??
    (currentBranch ? `origin/${currentBranch}` : 'origin');
  const pullUpstream =
    statusQuery.data?.upstream ??
    (currentBranch ? `origin/${currentBranch}` : 'origin');

  const refreshAfterPull = () => {
    if (!projectId) return;
    invalidate();
    void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
  };

  const pullBranch = async () => {
    if (!projectId) return;
    setPulling(true);
    try {
      const result = await api.gitPull(projectId);
      refreshAfterPull();
      toast({
        title: t('git.pullSuccess'),
        description: t('git.pulledCount', {
          branch: result.branch,
          count: result.pulled,
        }),
        variant: 'success',
      });
    } catch (error) {
      refreshAfterPull();
      let description = error instanceof Error ? error.message : undefined;
      if (error instanceof ApiClientError) {
        const key = errorTranslationKey(error.code) as MessageKey;
        if (key !== 'errors.gitFailed' && key !== 'errors.generic') {
          description = t(key);
        } else if (error.message) {
          description = error.message;
        }
        if (error.details) {
          description = description ? `${description} ${error.details}` : error.details;
        }
      }
      toast({
        title: t('git.pullFailed'),
        description,
        variant: 'error',
      });
    } finally {
      setPulling(false);
    }
  };

  const pushBranch = async () => {
    if (!projectId) return;
    setPushing(true);
    try {
      const result = await api.gitPush(projectId);
      invalidate();
      toast({
        title: t('git.pushSuccess'),
        description: t('git.pushedCount', {
          branch: result.branch,
          count: result.pushed,
        }),
        variant: 'success',
      });
    } catch (error) {
      invalidate();
      let description = error instanceof Error ? error.message : undefined;
      if (error instanceof ApiClientError) {
        const key = errorTranslationKey(error.code) as MessageKey;
        if (key !== 'errors.gitFailed' && key !== 'errors.generic') {
          description = t(key);
        } else if (error.message) {
          description = error.message;
        }
        if (error.details) {
          description = description ? `${description} ${error.details}` : error.details;
        }
      }
      toast({
        title: t('git.pushFailed'),
        description,
        variant: 'error',
      });
    } finally {
      setPushing(false);
    }
  };

  const deleteBranch = async (branchName: string) => {
    if (!projectId) return;
    const refreshBranches = () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['git', projectId, 'branches'] });
    };
    try {
      await api.gitBranch(projectId, { action: 'delete', name: branchName });
      refreshBranches();
      toast({
        title: t('git.branchDeleted'),
        description: branchName,
        variant: 'success',
      });
    } catch (error) {
      refreshBranches();
      let description = error instanceof Error ? error.message : undefined;
      if (error instanceof ApiClientError) {
        const key = errorTranslationKey(error.code) as MessageKey;
        if (key !== 'errors.gitFailed' && key !== 'errors.generic') {
          description = t(key);
        } else if (error.message) {
          description = error.message;
        }
        if (error.details) {
          description = description ? `${description} ${error.details}` : error.details;
        }
      }
      toast({
        title: t('git.deleteBranchFailed'),
        description,
        variant: 'error',
      });
    }
  };

  const stage = (change: GitChangeDto) =>
    runAction(() => api.gitAdd(projectId, [change.path]).then(() => undefined));
  const unstage = (change: GitChangeDto) =>
    runAction(() => api.gitUnstage(projectId, [change.path]).then(() => undefined));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">{t('git.title')}</p>
          <p className="truncate text-[10px] text-muted">
            {statusQuery.data?.isRepo
              ? currentBranch ?? t('layout.noBranch')
              : t('git.noRepo')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {statusQuery.data?.isRepo ? (
            <>
              <Tooltip content={t('git.pull')}>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  disabled={!canPull || busy || pushing || pulling}
                  onClick={() => setPullOpen(true)}
                  aria-label={t('git.pull')}
                >
                  {pulling ? <Loader2 className="animate-spin" /> : <Download />}
                  {t('git.pull')}
                </Button>
              </Tooltip>
              <Tooltip content={t('git.push')}>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  disabled={!canPush || busy || pushing || pulling}
                  onClick={() => setPushOpen(true)}
                  aria-label={t('git.push')}
                >
                  {pushing ? <Loader2 className="animate-spin" /> : <Upload />}
                  {t('git.push')}
                </Button>
              </Tooltip>
            </>
          ) : null}
          <Tooltip content={t('git.refresh')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={invalidate}
              aria-label={t('git.refresh')}
            >
              <RefreshCw />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {statusQuery.isLoading ? (
          <div className="space-y-2">
            <div className="h-8 animate-pulse rounded bg-hover" />
            <div className="h-24 animate-pulse rounded bg-hover" />
          </div>
        ) : null}
        {statusQuery.isError ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
            {t('errors.gitFailed')}
          </div>
        ) : null}
        {statusQuery.data && !statusQuery.data.isRepo ? (
          <div className="space-y-3 rounded-md border border-border bg-background p-3">
            <p className="text-xs text-muted">{t('git.notRepoHint')}</p>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void runAction(() => api.gitInit(projectId).then(() => undefined), t('git.init'))}
            >
              <GitBranch />
              {t('git.init')}
            </Button>
          </div>
        ) : null}

        {statusQuery.data?.isRepo ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 max-w-full">
                    <GitBranch />
                    <span className="truncate">{currentBranch ?? t('layout.noBranch')}</span>
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                  <DropdownMenuLabel>{t('git.branch')}</DropdownMenuLabel>
                  {branches.map((branch: GitBranchDto) => (
                    <DropdownMenuItem
                      key={branch.name}
                      onSelect={() => {
                        if (branch.current) return;
                        void runAction(
                          () => api.gitBranch(projectId, { action: 'switch', name: branch.name }).then(() => undefined),
                        );
                      }}
                    >
                      {branch.current ? <Check /> : <span className="size-4" />}
                      <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                    </DropdownMenuItem>
                  ))}
                  {deletableBranches.length > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>{t('git.deleteBranch')}</DropdownMenuLabel>
                      {deletableBranches.map((branch: GitBranchDto) => (
                        <DropdownMenuItem
                          key={`delete-${branch.name}`}
                          className="text-destructive"
                          onSelect={() => setDeleteBranchTarget(branch.name)}
                        >
                          <Trash2 />
                          <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setCreateBranchOpen(true)}>
                    <Plus />
                    {t('git.createBranch')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {statusQuery.data.upstream ? (
                <Badge variant="neutral">{statusQuery.data.upstream}</Badge>
              ) : null}
              {statusQuery.data.ahead > 0 ? <Badge variant="warning">↑{statusQuery.data.ahead}</Badge> : null}
              {statusQuery.data.behind > 0 ? <Badge variant="warning">↓{statusQuery.data.behind}</Badge> : null}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
                  {t('git.changes')}
                </p>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px]"
                    disabled={busy || changes.length === 0}
                    onClick={() =>
                      void runAction(() => api.gitAdd(projectId, changes.map((change) => change.path)).then(() => undefined))
                    }
                  >
                    {t('git.stageAll')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px]"
                    disabled={busy || staged.length === 0}
                    onClick={() =>
                      void runAction(() => api.gitUnstage(projectId, staged.map((change) => change.path)).then(() => undefined))
                    }
                  >
                    {t('git.unstageAll')}
                  </Button>
                </div>
              </div>
              {changes.length === 0 ? (
                <div className="rounded-md border border-border bg-background p-2 text-[11px] text-muted">
                  {t('git.noChanges')}
                </div>
              ) : (
                <div className="overflow-hidden rounded-md border border-border bg-background">
                  {changes.map((change) => (
                    <div
                      key={`${change.status}:${change.path}`}
                      className="flex items-center gap-1.5 border-b border-border px-2 py-1.5 last:border-b-0"
                    >
                      <span className="w-5 shrink-0 font-mono text-[10px] text-warning">
                        {change.status.trim() || 'M'}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-foreground" title={change.path}>
                        {change.path}
                      </span>
                      {change.unstaged || change.untracked ? (
                        <Tooltip content={t('git.stage')}>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-5"
                            disabled={busy}
                            onClick={() => void stage(change)}
                            aria-label={t('git.stage')}
                          >
                            <Plus className="size-3" />
                          </Button>
                        </Tooltip>
                      ) : null}
                      {change.staged ? (
                        <Tooltip content={t('git.unstage')}>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-5"
                            disabled={busy}
                            onClick={() => void unstage(change)}
                            aria-label={t('git.unstage')}
                          >
                            <Minus className="size-3" />
                          </Button>
                        </Tooltip>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 rounded-md border border-border bg-background p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="git-commit-message"
                  className="text-[10px] font-medium uppercase tracking-wide text-muted"
                >
                  {t('git.commitMessage')}
                </label>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  disabled={busy || generatingMessage}
                  onClick={() => void generateMessage()}
                >
                  <Sparkles className="size-3" />
                  {generatingMessage ? t('git.generatingMessage') : t('git.generateMessage')}
                </Button>
              </div>
              <Textarea
                id="git-commit-message"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder={t('git.commitPlaceholder')}
                className="min-h-16 text-xs"
                disabled={busy || generatingMessage}
              />
              <Button
                className="h-7 w-full"
                size="sm"
                disabled={busy || generatingMessage || !message.trim() || staged.length === 0}
                onClick={() =>
                  void runAction(async () => {
                    await api.gitCommit(projectId, message.trim());
                    setMessage('');
                  }, t('git.commitSuccess'))
                }
              >
                <GitCommit />
                {t('git.commit')}
              </Button>
              {staged.length === 0 ? (
                <p className="text-[10px] text-muted">{t('git.commitPlaceholder')}</p>
              ) : null}
            </div>

            <div>
              <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted">
                {t('git.history')}
              </p>
              {(logQuery.data?.commits ?? []).length === 0 ? (
                <p className="text-[11px] text-muted">{t('git.noHistory')}</p>
              ) : (
                <div className="space-y-1">
                  {(logQuery.data?.commits ?? []).map((commit) => (
                    <div key={commit.hash} className="rounded border border-border bg-background px-2 py-1.5">
                      <p className="truncate text-[11px] font-medium text-foreground">{commit.subject}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted">
                        <CircleDot className="size-2.5" />
                        <span className="font-mono">{commit.hash.slice(0, 7)}</span>
                        <span className="truncate">{commit.author}</span>
                        <span className="ml-auto shrink-0">
                          {formatDateTime(
                            Date.parse(commit.date),
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          )}
                        </span>
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-1 h-6 px-1.5 text-[10px]"
                        onClick={() => setRestoreCommit(commit)}
                      >
                        <RotateCcw className="size-3" />
                        {t('git.restoreFile')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <p className="text-[10px] leading-4 text-muted">{t('git.pushNote')}</p>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={pullOpen}
        onOpenChange={setPullOpen}
        title={t('git.pullConfirmTitle')}
        description={t('git.pullConfirm', {
          branch: currentBranch ?? '',
          count: behind,
          upstream: pullUpstream,
        })}
        confirmLabel={t('git.pull')}
        cancelLabel={t('common.cancel')}
        onConfirm={async () => {
          await pullBranch();
        }}
      />
      <ConfirmDialog
        open={pushOpen}
        onOpenChange={setPushOpen}
        title={t('git.pushConfirmTitle')}
        description={
          <span className="block space-y-1.5">
            <span className="block">
              {t('git.pushConfirm', {
                branch: currentBranch ?? '',
                count: unpushed,
                upstream: pushUpstream,
              })}
            </span>
            {statusQuery.data && !statusQuery.data.upstream ? (
              <span className="block text-[11px] text-muted">
                {t('git.pushUpstreamNote', { branch: currentBranch ?? '' })}
              </span>
            ) : null}
          </span>
        }
        confirmLabel={t('git.push')}
        cancelLabel={t('common.cancel')}
        onConfirm={async () => {
          await pushBranch();
        }}
      />
      <ConfirmDialog
        open={deleteBranchTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteBranchTarget(null);
        }}
        title={t('git.deleteBranchConfirmTitle')}
        description={t('git.deleteBranchConfirm', {
          branch: deleteBranchTarget ?? '',
        })}
        confirmLabel={t('git.deleteBranch')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (deleteBranchTarget) await deleteBranch(deleteBranchTarget);
        }}
      />
      <TextPromptDialog
        open={createBranchOpen}
        onOpenChange={setCreateBranchOpen}
        title={t('git.createBranch')}
        label={t('git.branchName')}
        placeholder="feature/my-change"
        confirmLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          await api.gitBranch(projectId, { action: 'create', name: value });
          invalidate();
          void queryClient.invalidateQueries({ queryKey: ['git', projectId, 'branches'] });
        }}
      />
      <GitRestoreFileDialog
        open={Boolean(restoreCommit)}
        onOpenChange={(open) => {
          if (!open) setRestoreCommit(null);
        }}
        projectId={projectId}
        commit={restoreCommit}
      />
    </div>
  );
}
