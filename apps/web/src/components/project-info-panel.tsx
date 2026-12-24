'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  Info,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  Skeleton,
  Textarea,
  Tooltip,
} from '@rumecode/ui';
import type { AgentMode, CheckpointDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { TextPromptDialog } from './text-prompt-dialog';

const MODE_LABEL_KEYS = {
  ask: 'modes.ask.label',
  plan: 'modes.plan.label',
  agent: 'modes.agent.label',
  auto: 'modes.auto.label',
} as const;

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
  const [createCheckpointOpen, setCreateCheckpointOpen] = React.useState(false);
  const [restoreTarget, setRestoreTarget] = React.useState<CheckpointDto | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);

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

  React.useEffect(() => {
    const project = projectQuery.data?.project;
    if (!project) return;
    setName(project.name);
    setDescription(project.description);
    setCustomInstructions(project.customInstructions);
    setDefaultModelId(project.defaultModelId ?? '');
    setDefaultMode(project.defaultMode);
  }, [projectQuery.data?.project.id, projectQuery.data?.project.updatedAt]);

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

  const restoreCheckpoint = async (checkpoint: CheckpointDto) => {
    try {
      const result = await api.restoreCheckpoint(projectId, checkpoint.id);
      toast({
        title: t('panels.info.checkpointRestored'),
        description:
          result.conflicts.length > 0
            ? t('panels.info.checkpointConflicts', { count: result.conflicts.length })
            : `${result.restoredFiles} file(s)`,
        variant: result.conflicts.length > 0 ? 'warning' : 'success',
      });
      clearEditor();
      void queryClient.invalidateQueries({ queryKey: ['project-checkpoints', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['file', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
      setRestoreTarget(null);
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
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
                        onClick={() => setRestoreTarget(checkpoint)}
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

        <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
          <Button variant="outline" size="sm" onClick={() => void exportZip()}>
            <Download />
            {t('project.exportZip')}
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
          await api.createCheckpoint(projectId, value);
          void queryClient.invalidateQueries({ queryKey: ['project-checkpoints', projectId] });
          toast({ title: t('git.checkpoint'), description: value, variant: 'success' });
        }}
      />
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        onOpenChange={(open) => {
          if (!open) setRestoreTarget(null);
        }}
        title={t('panels.info.restoreCheckpoint')}
        description={restoreTarget?.label}
        confirmLabel={t('panels.info.restoreCheckpoint')}
        cancelLabel={t('common.cancel')}
        onConfirm={async () => {
          if (restoreTarget) await restoreCheckpoint(restoreTarget);
        }}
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
