'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  FolderKanban,
  FolderOpen,
  GitBranch,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@rumecode/ui';
import type { AgentMode, ProjectDto } from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, triggerBlobDownload } from '@/lib/api';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { TextPromptDialog } from './text-prompt-dialog';

const MODE_LABEL_KEYS: Record<AgentMode, MessageKey> = {
  ask: 'modes.ask.label',
  plan: 'modes.plan.label',
  agent: 'modes.agent.label',
  auto: 'modes.auto.label',
};

export function ProjectsPanel() {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [renameProject, setRenameProject] = React.useState<ProjectDto | null>(null);
  const [deleteProject, setDeleteProject] = React.useState<ProjectDto | null>(null);
  const [importing, setImporting] = React.useState(false);
  const zipInputRef = React.useRef<HTMLInputElement | null>(null);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  });
  const projects = projectsQuery.data?.projects ?? [];

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    void queryClient.invalidateQueries({ queryKey: ['chats'] });
  };

  const importZipFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      toast({ title: t('project.importFailed'), description: t('project.zipSlip'), variant: 'error' });
      return;
    }
    setImporting(true);
    try {
      const name = file.name.replace(/\.zip$/i, '').slice(0, 120) || 'Imported project';
      const data = await file.arrayBuffer();
      const result = await api.importProjectZip(name, data);
      setActiveProjectId(result.project.id);
      setSidebarView('files');
      refresh();
      toast({ title: t('project.imported'), variant: 'success' });
    } catch (error) {
      toast({
        title: t('project.importFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setImporting(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const openProject = (project: ProjectDto) => {
    setActiveProjectId(project.id);
    setActiveChatId(null);
    setSidebarView('files');
    setMobileSidebarOpen(false);
  };

  const newChat = async (project: ProjectDto) => {
    try {
      const result = await api.createChat({ projectId: project.id });
      setActiveProjectId(project.id);
      setActiveChatId(result.chat.id);
      setSidebarView('chats');
      setMobileSidebarOpen(false);
      refresh();
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const exportProject = async (project: ProjectDto) => {
    try {
      const blob = await api.exportProjectZip(project.id);
      triggerBlobDownload(blob, `${project.slug}.zip`);
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const toggleFavorite = async (project: ProjectDto) => {
    try {
      await api.setProjectFavorite(project.id, !project.isFavorite);
      refresh();
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        const file = event.dataTransfer.files[0];
        if (file) {
          event.preventDefault();
          void importZipFile(file);
        }
      }}
    >
      <div className="flex flex-wrap gap-1.5 border-b border-border p-2.5">
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <FolderKanban />
          {t('project.new')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => zipInputRef.current?.click()} disabled={importing}>
          <Upload />
          {t('project.importZip')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setCloneOpen(true)}>
          <GitBranch />
          {t('project.clone')}
        </Button>
        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importZipFile(file);
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {projectsQuery.isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-24 animate-pulse rounded-md bg-hover" />
            ))}
          </div>
        ) : null}
        {!projectsQuery.isLoading && projects.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <FolderKanban className="mb-2 size-5 text-muted" />
            <p className="text-xs font-medium text-foreground">{t('project.noProjects')}</p>
            <p className="mt-1 text-[11px] text-muted">{t('project.noProjectsHint')}</p>
          </div>
        ) : null}
        <div className="space-y-2">
          {projects.map((project) => {
            const active = project.id === activeProjectId;
            return (
              <div
                key={project.id}
                className={`rounded-md border p-2.5 ${
                  active ? 'border-accent/40 bg-accent/10' : 'border-border bg-background'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openProject(project)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-semibold text-foreground">{project.name}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted">
                      {project.description || project.slug}
                    </p>
                  </button>
                  <div className="flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      onClick={() => void toggleFavorite(project)}
                      aria-label={t('project.favorite')}
                    >
                      <Star className={project.isFavorite ? 'fill-warning text-warning' : ''} />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" className="size-6" aria-label={t('common.actions')}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openProject(project)}>
                          <FolderOpen />
                          {t('project.open')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void newChat(project)}>
                          <MessageSquarePlus />
                          {t('project.openInChat')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setRenameProject(project)}>
                          <Pencil />
                          {t('project.rename')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void exportProject(project)}>
                          <Download />
                          {t('project.exportZip')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive"
                          onSelect={() => setDeleteProject(project)}
                        >
                          <Trash2 />
                          {t('project.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge variant={active ? 'default' : 'neutral'}>{project.slug}</Badge>
                  {project.defaultMode ? (
                    <Badge variant="outline">{t(MODE_LABEL_KEYS[project.defaultMode])}</Badge>
                  ) : null}
                  {project.isFavorite ? (
                    <Badge variant="warning">
                      <Star className="size-2.5" />
                      {t('project.favorite')}
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-2 flex gap-1.5">
                  <Button variant="outline" size="sm" className="h-7 flex-1" onClick={() => void newChat(project)}>
                    <MessageSquarePlus />
                    {t('sidebar.newChat')}
                  </Button>
                  <Button variant="secondary" size="sm" className="h-7 flex-1" onClick={() => openProject(project)}>
                    <FolderOpen />
                    {t('project.files')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <TextPromptDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={t('project.new')}
        description={t('providers.presetHint')}
        label={t('project.name')}
        placeholder={t('project.namePlaceholder')}
        confirmLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          const result = await api.createProject({ name: value });
          setActiveProjectId(result.project.id);
          refresh();
          toast({ title: t('project.created'), variant: 'success' });
        }}
      />
      <TextPromptDialog
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        title={t('project.clone')}
        description={t('project.cloneHint')}
        label={t('project.cloneUrl')}
        placeholder="https://github.com/owner/repository.git"
        confirmLabel={t('project.clone')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          const result = await api.cloneProject({ url: value });
          setActiveProjectId(result.project.id);
          setSidebarView('files');
          refresh();
          toast({ title: t('project.imported'), variant: 'success' });
        }}
      />
      <TextPromptDialog
        open={Boolean(renameProject)}
        onOpenChange={(open) => {
          if (!open) setRenameProject(null);
        }}
        title={t('project.rename')}
        label={t('project.name')}
        initialValue={renameProject?.name ?? ''}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          if (!renameProject) return;
          await api.updateProject(renameProject.id, { name: value });
          refresh();
          setRenameProject(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteProject)}
        onOpenChange={(open) => {
          if (!open) setDeleteProject(null);
        }}
        title={t('project.delete')}
        description={t('project.deleteConfirm', { name: deleteProject?.name ?? '' })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (!deleteProject) return;
          await api.deleteProject(deleteProject.id);
          if (activeProjectId === deleteProject.id) {
            setActiveProjectId(null);
            setActiveChatId(null);
          }
          refresh();
          setDeleteProject(null);
        }}
      />
    </div>
  );
}
