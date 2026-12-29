'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Download,
  EyeOff,
  FileText,
  History,
  Info,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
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
  Skeleton,
  Textarea,
  Tooltip,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import {
  PERMISSION_DECISIONS,
  PERMISSION_KEYS,
  formatBytes,
  permissionsFromSettings,
  type AgentMode,
  type CheckpointDto,
  type CheckpointFileChange,
  type PermissionDecision,
  type PermissionKey,
  type PermissionMap,
} from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { formatDateTime, formatNumber } from '@/lib/format';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { TextPromptDialog } from './text-prompt-dialog';
import { IgnoreFilesDialog } from './ignore-files-dialog';
import { InstructionFilesDialog } from './instruction-files-dialog';
import { AgentRunsDialog } from './agent-runs-dialog';

const MODE_LABEL_KEYS = {
  ask: 'modes.ask.label',
  plan: 'modes.plan.label',
  agent: 'modes.agent.label',
  auto: 'modes.auto.label',
} as const;

const CHECKPOINT_CHANGE_META: Record<
  CheckpointFileChange,
  { labelKey: MessageKey; variant: 'success' | 'warning' | 'destructive' }
> = {
  added: { labelKey: 'panels.info.checkpointChangeAdded', variant: 'success' },
  modified: { labelKey: 'panels.info.checkpointChangeModified', variant: 'warning' },
  deleted: { labelKey: 'panels.info.checkpointChangeDeleted', variant: 'destructive' },
};

const PERMISSION_DECISION_LABEL_KEYS: Record<PermissionDecision, MessageKey> = {
  allow: 'settings.permissions.allow',
  approval: 'settings.permissions.approval',
  deny: 'settings.permissions.deny',
};

const PERMISSION_DECISION_ORDER: Record<PermissionDecision, number> = {
  allow: 0,
  approval: 1,
  deny: 2,
};

const PROJECT_PERMISSION_ROWS: Array<{ key: PermissionKey; labelKey: MessageKey }> = [
  { key: 'fs.read', labelKey: 'settings.permissions.read' },
  { key: 'fs.write', labelKey: 'settings.permissions.write' },
  { key: 'fs.delete', labelKey: 'settings.permissions.delete' },
  { key: 'command.execute', labelKey: 'settings.permissions.command' },
  { key: 'git.write', labelKey: 'settings.permissions.git' },
  { key: 'task.write', labelKey: 'settings.permissions.task' },
  { key: 'network', labelKey: 'settings.permissions.network' },
  { key: 'checkpoint.restore', labelKey: 'settings.permissions.restore' },
];

function isStricterOrEqualPermission(
  decision: PermissionDecision,
  base: PermissionDecision,
): boolean {
  return PERMISSION_DECISION_ORDER[decision] >= PERMISSION_DECISION_ORDER[base];
}

function stricterPermission(
  left: PermissionDecision,
  right: PermissionDecision,
): PermissionDecision {
  return PERMISSION_DECISION_ORDER[left] >= PERMISSION_DECISION_ORDER[right] ? left : right;
}

function sanitizePermissionOverrides(
  overrides: Partial<PermissionMap>,
  globalPolicy: PermissionMap,
): Partial<PermissionMap> {
  const result: Partial<PermissionMap> = {};
  for (const key of PERMISSION_KEYS) {
    const value = overrides[key];
    if (value && isStricterOrEqualPermission(value, globalPolicy[key])) result[key] = value;
  }
  return result;
}

export function ProjectInfoPanel() {
  const { t, locale, settings } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const clearEditor = useEditorStore((state) => state.clearAll);

  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [customInstructions, setCustomInstructions] = React.useState('');
  const [defaultModelId, setDefaultModelId] = React.useState('');
  const [defaultMode, setDefaultMode] = React.useState<AgentMode>('ask');
  const [saving, setSaving] = React.useState(false);
  const [savingPermissions, setSavingPermissions] = React.useState(false);
  const [permissionDraft, setPermissionDraft] = React.useState<Partial<PermissionMap>>({});
  const [permissionsDirty, setPermissionsDirty] = React.useState(false);
  const [createCheckpointOpen, setCreateCheckpointOpen] = React.useState(false);
  const [restoreTarget, setRestoreTarget] = React.useState<CheckpointDto | null>(null);
  const [selectedRestorePaths, setSelectedRestorePaths] = React.useState<Set<string>>(
    new Set(),
  );
  const [restoringMode, setRestoringMode] = React.useState<'all' | 'selected' | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [ignoreFilesOpen, setIgnoreFilesOpen] = React.useState(false);
  const [instructionFilesOpen, setInstructionFilesOpen] = React.useState(false);
  const [agentRunsOpen, setAgentRunsOpen] = React.useState(false);

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.getProject(projectId!),
    enabled: Boolean(projectId),
  });
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    enabled: Boolean(projectId),
  });
  const checkpointsQuery = useQuery({
    queryKey: ['project-checkpoints', projectId],
    queryFn: () => api.listCheckpoints(projectId!),
    enabled: Boolean(projectId),
  });
  const previewQuery = useQuery({
    queryKey: ['project-checkpoint-preview', projectId, restoreTarget?.id],
    queryFn: () => api.previewCheckpoint(projectId!, restoreTarget!.id),
    enabled: Boolean(projectId && restoreTarget),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const restoreTargetId = restoreTarget?.id;
  React.useEffect(() => {
    const data = previewQuery.data;
    if (!data || !restoreTargetId || data.checkpointId !== restoreTargetId) {
      setSelectedRestorePaths(new Set());
      return;
    }
    setSelectedRestorePaths(new Set(data.files.map((file) => file.path)));
  }, [previewQuery.data, restoreTargetId]);
  const permissionsQuery = useQuery({
    queryKey: ['project-permissions', projectId],
    queryFn: () => api.getProjectPermissions(projectId!),
    enabled: Boolean(projectId),
  });
  const globalPolicy = React.useMemo(() => permissionsFromSettings(settings), [settings]);

  React.useEffect(() => {
    const project = projectQuery.data?.project;
    if (!project) return;
    setName(project.name);
    setDescription(project.description);
    setCustomInstructions(project.customInstructions);
    setDefaultModelId(project.defaultModelId ?? '');
    setDefaultMode(project.defaultMode);
  }, [projectQuery.data?.project.id, projectQuery.data?.project.updatedAt]);

  React.useEffect(() => {
    setPermissionDraft({});
    setPermissionsDirty(false);
  }, [projectId]);

  React.useEffect(() => {
    if (!projectId || permissionsDirty) return;
    const state = permissionsQuery.data?.permissions;
    if (!state) return;
    setPermissionDraft(sanitizePermissionOverrides(state.projectOverrides, globalPolicy));
  }, [permissionsQuery.data, permissionsDirty, projectId, globalPolicy]);

  if (!projectId) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <Info className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('panels.noProject')}</p>
      </div>
    );
  }
  if (projectQuery.isLoading) {
    return (
      <div className="space-y-3 p-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (projectQuery.isError || !projectQuery.data?.project) {
    return (
      <div className="m-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
        {projectQuery.error instanceof Error ? projectQuery.error.message : t('errors.notFound')}
      </div>
    );
  }
  const project = projectQuery.data.project;
  const preview = previewQuery.data;
  const restoring = restoringMode !== null;
  const listedConflictPaths = new Set(
    (preview?.files ?? []).map((file) => file.path),
  );
  const unlistedConflicts = (preview?.conflicts ?? []).filter(
    (conflict) => !listedConflictPaths.has(conflict.path),
  );
  const toggleRestorePath = (path: string) => {
    if (restoring) return;
    setSelectedRestorePaths((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const saveProject = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await api.updateProject(projectId, {
        name: name.trim(),
        description,
        customInstructions,
        defaultModelId: defaultModelId || null,
        defaultMode,
      });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      toast({ title: t('settings.saved'), variant: 'success' });
    } catch (error) {
      toast({
        title: t('settings.saveFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const savePermissions = async () => {
    if (!projectId) return;
    setSavingPermissions(true);
    try {
      const overrides = sanitizePermissionOverrides(permissionDraft, globalPolicy);
      const result = await api.updateProjectPermissions(projectId, overrides);
      queryClient.setQueryData(['project-permissions', projectId], result);
      setPermissionDraft(result.permissions.projectOverrides);
      setPermissionsDirty(false);
      toast({ title: t('project.permissionsSaved'), variant: 'success' });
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
        title: t('project.permissionsSaveFailed'),
        description,
        variant: 'error',
      });
    } finally {
      setSavingPermissions(false);
    }
  };

  const restoreCheckpoint = async (checkpoint: CheckpointDto, paths?: string[]) => {
    if (restoringMode !== null) return;
    setRestoringMode(paths === undefined ? 'all' : 'selected');
    try {
      const result = await api.restoreCheckpoint(projectId, checkpoint.id, paths);
      toast({
        title: t('panels.info.checkpointRestored'),
        description:
          result.conflicts.length > 0
            ? t('panels.info.checkpointRestoreWithConflicts', {
                restored: result.restoredFiles,
                conflicts: result.conflicts.length,
              })
            : t('panels.info.checkpointRestoredFiles', { count: result.restoredFiles }),
        variant: result.conflicts.length > 0 ? 'warning' : 'success',
      });
      clearEditor();
      void queryClient.invalidateQueries({ queryKey: ['project-checkpoints', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-checkpoint-preview', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
      setRestoreTarget(null);
      setSelectedRestorePaths(new Set());
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setRestoringMode(null);
    }
  };

  const exportZip = async () => {
    try {
      const blob = await api.exportProjectZip(projectId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${project.slug}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  return (
    <div className="h-full overflow-y-auto p-3">
      <div className="space-y-4">
        <div className="grid gap-1.5">
          <Label htmlFor="project-info-name">{t('project.name')}</Label>
          <Input
            id="project-info-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="project-info-description">{t('project.description')}</Label>
          <Textarea
            id="project-info-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="min-h-16"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="project-info-model">{t('project.defaultModel')}</Label>
            <Select
              id="project-info-model"
              value={defaultModelId}
              onChange={(event) => setDefaultModelId(event.target.value)}
            >
              <option value="">{t('common.none')}</option>
              {(modelsQuery.data?.models ?? []).map((model) => (
                <option key={model.id} value={model.id}>
                  {model.displayName} · {model.provider.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="project-info-mode">{t('project.defaultMode')}</Label>
            <Select
              id="project-info-mode"
              value={defaultMode}
              onChange={(event) => setDefaultMode(event.target.value as AgentMode)}
            >
              {(Object.keys(MODE_LABEL_KEYS) as AgentMode[]).map((mode) => (
                <option key={mode} value={mode}>
                  {t(MODE_LABEL_KEYS[mode])}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="project-info-instructions">{t('project.instructions')}</Label>
          <Textarea
            id="project-info-instructions"
            value={customInstructions}
            onChange={(event) => setCustomInstructions(event.target.value)}
            className="min-h-28 font-mono text-xs"
          />
          <p className="text-[11px] leading-5 text-muted">{t('project.instructionsHint')}</p>
        </div>
        <Button onClick={() => void saveProject()} disabled={saving || !name.trim()}>
          <Save />
          {saving ? t('app.saving') : t('common.save')}
        </Button>

        <div className="rounded-md border border-border p-2.5 text-[11px]">
          <div className="grid gap-1.5">
            <div className="flex justify-between gap-3">
              <span className="text-muted">{t('project.slug')}</span>
              <span className="font-mono text-foreground">{project.slug}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">{t('panels.info.path')}</span>
              <span className="truncate font-mono text-foreground">projects/{project.id}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">{t('panels.info.created')}</span>
              <span className="text-foreground">
                {formatDateTime(project.createdAt, locale, settings.timezone, settings.dateFormat)}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">{t('panels.info.updated')}</span>
              <span className="text-foreground">
                {formatDateTime(project.updatedAt, locale, settings.timezone, settings.dateFormat)}
              </span>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
              {t('panels.info.checkpoints')}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[10px]"
              onClick={() => setCreateCheckpointOpen(true)}
            >
              <Plus className="size-3" />
              {t('git.checkpoint')}
            </Button>
          </div>
          {(checkpointsQuery.data?.checkpoints ?? []).length === 0 ? (
            <p className="rounded-md border border-border bg-background p-2 text-[11px] text-muted">
              {t('panels.info.noCheckpoints')}
            </p>
          ) : (
            <div className="space-y-1">
              {(checkpointsQuery.data?.checkpoints ?? []).map((checkpoint) => (
                <div
                  key={checkpoint.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-foreground">
                      {checkpoint.label}
                    </p>
                    <p className="text-[10px] text-muted">
                      {formatDateTime(
                        checkpoint.createdAt,
                        locale,
                        settings.timezone,
                        settings.dateFormat,
                      )}
                      {checkpoint.kind === 'snapshot' && checkpoint.fileCount !== null
                        ? ` · ${t('panels.info.checkpointSnapshotMeta', {
                            count: formatNumber(checkpoint.fileCount, locale),
                            size: formatBytes(checkpoint.totalBytes ?? 0),
                          })}`
                        : ''}
                      {checkpoint.restoredAt ? ` · ${t('panels.info.restoreCheckpoint')}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {checkpoint.restoredAt ? (
                      <Badge variant="success">{t('panels.info.restoreCheckpoint')}</Badge>
                    ) : null}
                    <Tooltip content={t('panels.info.restoreCheckpoint')}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="size-6"
                        onClick={() => {
                          setRestoreTarget(checkpoint);
                          setSelectedRestorePaths(new Set());
                        }}
                        aria-label={t('panels.info.restoreCheckpoint')}
                      >
                        <RotateCcw />
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
              {t('project.permissions')}
            </p>
            <p className="mt-1 text-[11px] leading-4 text-muted">
              {t('project.permissionsHint')}
            </p>
          </div>
          {permissionsQuery.isLoading ? (
            <div className="space-y-1.5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : permissionsQuery.isError ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
              <p>{t('project.permissionsLoadFailed')}</p>
              {permissionsQuery.error instanceof Error ? (
                <p className="mt-1 break-words">{permissionsQuery.error.message}</p>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                className="mt-2 h-6 px-2 text-[10px]"
                onClick={() => void permissionsQuery.refetch()}
              >
                {t('common.retry')}
              </Button>
            </div>
          ) : (
            <>
              {permissionsQuery.data?.permissions.fileError ? (
                <div className="flex items-start gap-1.5 rounded-md border border-warning/25 bg-warning/5 p-2 text-[11px] leading-4 text-warning">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {permissionsQuery.data.permissions.fileError === 'invalid_json'
                      ? t('project.permissionsFileInvalidJson')
                      : t('project.permissionsFileInvalidSchema')}
                  </span>
                </div>
              ) : null}
              <div className="space-y-1.5">
                {PROJECT_PERMISSION_ROWS.map((row) => {
                  const globalDecision = globalPolicy[row.key];
                  const stored = permissionDraft[row.key];
                  const override =
                    stored && isStricterOrEqualPermission(stored, globalDecision)
                      ? stored
                      : undefined;
                  const effective = override
                    ? stricterPermission(globalDecision, override)
                    : globalDecision;
                  return (
                    <div
                      key={row.key}
                      className="rounded-md border border-border bg-background p-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-foreground">
                          {t(row.labelKey)}
                        </span>
                        <span className="shrink-0 text-[10px] text-muted">
                          {t('project.permissionsEffective', {
                            value: t(PERMISSION_DECISION_LABEL_KEYS[effective]),
                          })}
                        </span>
                      </div>
                      <Select
                        id={`project-permission-${row.key}`}
                        aria-label={t(row.labelKey)}
                        value={override ?? ''}
                        onChange={(event) => {
                          const value = event.target.value as PermissionDecision | '';
                          setPermissionDraft((current) => {
                            const next = { ...current };
                            if (value) next[row.key] = value;
                            else delete next[row.key];
                            return next;
                          });
                          setPermissionsDirty(true);
                        }}
                        className="mt-1.5 h-8 text-[11px]"
                      >
                        <option value="">
                          {t('project.permissionsInherit', {
                            value: t(PERMISSION_DECISION_LABEL_KEYS[globalDecision]),
                          })}
                        </option>
                        {PERMISSION_DECISIONS.map((decision) => (
                          <option
                            key={decision}
                            value={decision}
                            disabled={!isStricterOrEqualPermission(decision, globalDecision)}
                          >
                            {t(PERMISSION_DECISION_LABEL_KEYS[decision])}
                          </option>
                        ))}
                      </Select>
                      <p className="mt-1 text-[10px] text-muted">
                        {t('project.permissionsGlobal', {
                          value: t(PERMISSION_DECISION_LABEL_KEYS[globalDecision]),
                        })}
                      </p>
                      {globalDecision !== 'allow' ? (
                        <p className="text-[10px] text-muted">
                          {t('project.permissionsLooserDisabled', {
                            global: t(PERMISSION_DECISION_LABEL_KEYS[globalDecision]),
                          })}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <Button
                size="sm"
                onClick={() => void savePermissions()}
                disabled={
                  savingPermissions ||
                  (!permissionsDirty && !permissionsQuery.data?.permissions.fileError)
                }
              >
                <Save />
                {savingPermissions ? t('app.saving') : t('common.save')}
              </Button>
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
          <Button variant="outline" size="sm" onClick={() => void exportZip()}>
            <Download />
            {t('project.exportZip')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setIgnoreFilesOpen(true)}>
            <EyeOff />
            {t('ignoreFiles.open')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAgentRunsOpen(true)}>
            <History />
            {t('agentHistory.open')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setInstructionFilesOpen(true)}>
            <FileText />
            {t('instructionFiles.open')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDeleteOpen(true)} className="text-destructive">
            <Trash2 />
            {t('project.delete')}
          </Button>
        </div>
      </div>

      <TextPromptDialog
        open={createCheckpointOpen}
        onOpenChange={setCreateCheckpointOpen}
        title={t('git.checkpoint')}
        label={t('git.checkpoint')}
        initialValue={t('git.checkpoint')}
        confirmLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          const result = await api.createCheckpoint(projectId, value);
          void queryClient.invalidateQueries({ queryKey: ['project-checkpoints', projectId] });
          const created = result.checkpoint;
          toast({
            title: t('git.checkpoint'),
            description:
              created.kind === 'snapshot' && created.fileCount !== null
                ? `${value} · ${t('panels.info.checkpointCreatedSummary', {
                    count: formatNumber(created.fileCount, locale),
                    size: formatBytes(created.totalBytes ?? 0),
                  })}`
                : value,
            variant: 'success',
          });
        }}
      />
      <Dialog
        open={Boolean(restoreTarget)}
        onOpenChange={(open) => {
          if (!open && !restoring) {
            setRestoreTarget(null);
            setSelectedRestorePaths(new Set());
          }
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('panels.info.restoreCheckpoint')}</DialogTitle>
            <DialogDescription>{restoreTarget?.label ?? ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {previewQuery.isLoading ? (
              <p className="text-muted">{t('panels.info.checkpointPreviewLoading')}</p>
            ) : null}
            {previewQuery.isError ? (
              <p className="text-destructive">
                {t('panels.info.checkpointPreviewError')}
                {previewQuery.error instanceof Error ? ` ${previewQuery.error.message}` : ''}
              </p>
            ) : null}
            {preview ? (
              preview.kind === 'empty' ? (
                <p className="text-muted">{t('panels.info.checkpointPreviewEmpty')}</p>
              ) : (
                <>
                  <p className="font-medium text-foreground">
                    {preview.filesToRestore > 0
                      ? t('panels.info.checkpointPreviewFiles', {
                          count: formatNumber(preview.filesToRestore, locale),
                        })
                      : preview.hasChanges
                        ? t('panels.info.checkpointPreviewFolderChanges')
                        : preview.conflicts.length === 0
                          ? t('panels.info.checkpointPreviewNoChanges')
                          : t('panels.info.checkpointPreviewNothingToRestore')}
                  </p>
                  {preview.conflicts.length > 0 ? (
                    <p className="text-warning">
                      {t('panels.info.checkpointPreviewConflicts', {
                        count: formatNumber(preview.conflicts.length, locale),
                      })}
                    </p>
                  ) : (
                    <p className="text-muted">
                      {t('panels.info.checkpointPreviewNoConflicts')}
                    </p>
                  )}
                  {preview.files.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-medium text-muted">
                          {t('panels.info.checkpointFileList')}
                        </p>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-[10px]"
                            disabled={
                              restoring ||
                              selectedRestorePaths.size === preview.files.length
                            }
                            onClick={() =>
                              setSelectedRestorePaths(
                                new Set(preview.files.map((file) => file.path)),
                              )
                            }
                          >
                            {t('panels.info.checkpointSelectAll')}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-[10px]"
                            disabled={restoring || selectedRestorePaths.size === 0}
                            onClick={() => setSelectedRestorePaths(new Set())}
                          >
                            {t('panels.info.checkpointDeselectAll')}
                          </Button>
                        </div>
                      </div>
                      <div className="max-h-56 overflow-y-auto rounded-md border border-border bg-background">
                        {preview.files.map((file) => {
                          const meta = CHECKPOINT_CHANGE_META[file.change];
                          return (
                            <label
                              key={file.path}
                              className="flex cursor-pointer items-start gap-2 border-b border-border px-2 py-1.5 last:border-b-0 hover:bg-hover/50"
                              title={file.conflict ? file.reason ?? undefined : file.path}
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 size-3.5 shrink-0 cursor-pointer"
                                style={{ accentColor: 'var(--accent)' }}
                                checked={selectedRestorePaths.has(file.path)}
                                disabled={restoring}
                                onChange={() => toggleRestorePath(file.path)}
                                aria-label={file.path}
                              />
                              <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">
                                {file.path}
                              </span>
                              <span className="flex shrink-0 items-center gap-1">
                                <Badge variant={meta.variant}>{t(meta.labelKey)}</Badge>
                                {file.conflict ? (
                                  <Badge variant="warning">
                                    {t('panels.info.checkpointConflictBadge')}
                                  </Badge>
                                ) : null}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                  {unlistedConflicts.length > 0 ? (
                    <div className="max-h-28 overflow-y-auto rounded border border-border bg-background p-1.5 font-mono text-[11px] text-muted">
                      {unlistedConflicts.map((conflict) => (
                        <span
                          key={conflict.path}
                          className="block truncate"
                          title={conflict.reason}
                        >
                          {conflict.path}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </>
              )
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setRestoreTarget(null);
                setSelectedRestorePaths(new Set());
              }}
              disabled={restoring}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                if (restoreTarget) void restoreCheckpoint(restoreTarget);
              }}
              disabled={
                restoring ||
                previewQuery.isLoading ||
                previewQuery.isError ||
                !preview ||
                preview.kind === 'empty' ||
                !preview.hasChanges
              }
            >
              {restoringMode === 'all' ? <Loader2 className="animate-spin" /> : null}
              {t('panels.info.restoreAll')}
            </Button>
            <Button
              onClick={() => {
                if (restoreTarget) {
                  void restoreCheckpoint(restoreTarget, [...selectedRestorePaths]);
                }
              }}
              disabled={
                restoring ||
                previewQuery.isLoading ||
                previewQuery.isError ||
                !preview ||
                preview.kind === 'empty' ||
                selectedRestorePaths.size === 0
              }
            >
              {restoringMode === 'selected' ? <Loader2 className="animate-spin" /> : null}
              {t('panels.info.restoreSelected')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <IgnoreFilesDialog
        open={ignoreFilesOpen}
        onOpenChange={setIgnoreFilesOpen}
        projectId={projectId}
      />
      <InstructionFilesDialog
        open={instructionFilesOpen}
        onOpenChange={setInstructionFilesOpen}
        projectId={projectId}
      />
      <AgentRunsDialog
        open={agentRunsOpen}
        onOpenChange={setAgentRunsOpen}
        projectId={projectId}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('project.delete')}
        description={t('project.deleteConfirm', { name: project.name })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          await api.deleteProject(projectId);
          clearEditor();
          setActiveProjectId(null);
          setActiveChatId(null);
          setSidebarView('projects');
          void queryClient.invalidateQueries({ queryKey: ['projects'] });
          void queryClient.invalidateQueries({ queryKey: ['chats'] });
          setDeleteOpen(false);
        }}
      />
    </div>
  );
}
