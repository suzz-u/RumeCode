'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Bot,
  Code2,
  Cpu,
  Database,
  FileText,
  FolderKanban,
  Info,
  Keyboard,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Palette,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useIsMobile } from '@/hooks/use-is-mobile';
import { api } from '@/lib/api';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { describeApiError } from './provider-form-dialog';
import { SETTINGS_SECTIONS, type SettingsSection } from './settings-dialog';
import { useToast } from './toast';

type PaletteGroupId =
  | 'actions'
  | 'navigation'
  | 'settings'
  | 'chats'
  | 'projects'
  | 'files';

interface PaletteCommand {
  id: string;
  group: PaletteGroupId;
  label: string;
  description?: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

const GROUP_ORDER: Array<{ id: PaletteGroupId; titleKey: MessageKey }> = [
  { id: 'actions', titleKey: 'commandPalette.section.actions' },
  { id: 'navigation', titleKey: 'commandPalette.section.navigation' },
  { id: 'settings', titleKey: 'settings.title' },
  { id: 'chats', titleKey: 'commandPalette.section.chats' },
  { id: 'projects', titleKey: 'commandPalette.section.projects' },
  { id: 'files', titleKey: 'commandPalette.section.files' },
];

const SETTINGS_ICONS: Record<SettingsSection, React.ReactNode> = {
  general: <Settings />,
  appearance: <Palette />,
  providers: <Server />,
  models: <Cpu />,
  agent: <Bot />,
  permissions: <ShieldCheck />,
  editor: <Code2 />,
  terminal: <Terminal />,
  data: <Database />,
  about: <Info />,
};

export function CommandPalette({
  open,
  onOpenChange,
  onNewChat,
  onOpenSettings,
  onOpenUsage,
  onOpenShortcuts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNewChat: () => void;
  onOpenSettings: (section?: string) => void;
  onOpenUsage: () => void;
  onOpenShortcuts: () => void;
}) {
  const { t, settings } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const activeChatId = useUiStore((state) => state.activeChatId);
  const sidebarVisible = useUiStore((state) => state.sidebarVisible);
  const rightVisible = useUiStore((state) => state.rightVisible);
  const bottomVisible = useUiStore((state) => state.bottomVisible);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setSidebarVisible = useUiStore((state) => state.setSidebarVisible);
  const setRightVisible = useUiStore((state) => state.setRightVisible);
  const setBottomVisible = useUiStore((state) => state.setBottomVisible);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const setMobileRightOpen = useUiStore((state) => state.setMobileRightOpen);
  const focusSearch = useUiStore((state) => state.focusSearch);

  const debouncedQuery = useDebouncedValue(query, 200);

  const chatsQuery = useQuery({
    queryKey: ['chats', { palette: true }],
    queryFn: () => api.listChats({ limit: 50 }),
    enabled: open,
    staleTime: 15_000,
    retry: false,
  });
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
    enabled: open,
    staleTime: 15_000,
  });
  const fileSearchQuery = useQuery({
    queryKey: ['palette-files', activeProjectId, debouncedQuery],
    queryFn: () =>
      api.searchFiles(activeProjectId!, {
        pattern: debouncedQuery.trim(),
        maxResults: 20,
      }),
    enabled: open && Boolean(activeProjectId) && debouncedQuery.trim().length > 0,
    staleTime: 5_000,
    retry: false,
  });

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery]);

  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);

  const toggleTheme = React.useCallback(async () => {
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    try {
      const updated = await api.updateSettings({ theme: next });
      queryClient.setQueryData(['settings'], updated);
      toast({ title: t('settings.saved'), variant: 'success' });
    } catch (error) {
      toast({
        title: t('settings.saveFailed'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    }
  }, [queryClient, settings.theme, t, toast]);

  const commands = React.useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [];
    list.push(
      {
        id: 'action:new-chat',
        group: 'actions',
        label: t('sidebar.newChat'),
        keywords: 'new chat create',
        icon: <MessageSquarePlus />,
        run: () => {
          close();
          onNewChat();
        },
      },
      {
        id: 'action:usage',
        group: 'actions',
        label: t('sidebar.usage'),
        keywords: 'usage tokens cost stats dashboard',
        icon: <BarChart3 />,
        run: () => {
          close();
          onOpenUsage();
        },
      },
      {
        id: 'action:shortcuts',
        group: 'actions',
        label: t('shortcuts.open'),
        keywords: 'shortcuts keyboard help',
        icon: <Keyboard />,
        run: () => {
          close();
          onOpenShortcuts();
        },
      },
      {
        id: 'action:toggle-sidebar',
        group: 'actions',
        label: sidebarVisible ? t('sidebar.collapse') : t('sidebar.expand'),
        keywords: 'sidebar panel layout toggle',
        icon: <PanelLeft />,
        run: () => {
          close();
          if (isMobile) setMobileSidebarOpen(!sidebarVisible);
          else setSidebarVisible(!sidebarVisible);
        },
      },
      {
        id: 'action:toggle-bottom',
        group: 'actions',
        label: t('layout.bottomPanel'),
        keywords: 'terminal bottom panel toggle',
        icon: <Terminal />,
        run: () => {
          close();
          setBottomVisible(!bottomVisible);
        },
      },
      {
        id: 'action:toggle-right',
        group: 'actions',
        label: t('layout.rightPanel'),
        keywords: 'right panel editor preview toggle',
        icon: <PanelRight />,
        run: () => {
          close();
          if (isMobile) setMobileRightOpen(true);
          else setRightVisible(!rightVisible);
        },
      },
      {
        id: 'action:toggle-theme',
        group: 'actions',
        label: t('commandPalette.toggleTheme'),
        description: t(settings.theme === 'dark' ? 'setup.theme.dark' : 'setup.theme.light'),
        keywords: 'theme dark light appearance colors',
        icon: settings.theme === 'dark' ? <Sun /> : <Moon />,
        run: () => {
          close();
          void toggleTheme();
        },
      },
      {
        id: 'action:check-updates',
        group: 'actions',
        label: t('commandPalette.checkUpdates'),
        description: t('settings.about.updates'),
        keywords: 'update version release github check',
        icon: <RefreshCw />,
        run: () => {
          close();
          onOpenSettings('about');
        },
      },
      {
        id: 'navigation:search-chats',
        group: 'navigation',
        label: t('commandPalette.searchChats'),
        keywords: 'search chats find',
        icon: <Search />,
        run: () => {
          close();
          setSidebarVisible(true);
          if (isMobile) setMobileSidebarOpen(true);
          setSidebarView('search');
          focusSearch();
        },
      },
    );

    for (const section of SETTINGS_SECTIONS) {
      list.push({
        id: `settings:${section}`,
        group: 'settings',
        label: t(`settings.section.${section}` as MessageKey),
        keywords: 'settings preferences options',
        icon: SETTINGS_ICONS[section],
        run: () => {
          close();
          onOpenSettings(section);
        },
      });
    }

    const needle = query.trim().toLowerCase();
    const matches = (value: string): boolean =>
      !needle || value.toLowerCase().includes(needle);

    const projects = projectsQuery.data?.projects ?? [];
    for (const project of projects) {
      const haystack = `${project.name}\n${project.slug}\n${project.description}`;
      if (!matches(haystack)) continue;
      list.push({
        id: `project:${project.id}`,
        group: 'projects',
        label: project.name,
        description: project.description || project.slug,
        icon: <FolderKanban />,
        run: () => {
          close();
          setActiveProjectId(project.id);
          setActiveChatId(null);
          setSidebarVisible(true);
          setSidebarView('files');
          if (isMobile) setMobileSidebarOpen(false);
        },
      });
    }

    const chats = chatsQuery.data?.chats ?? [];
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    for (const chat of chats) {
      const haystack = `${chat.title}\n${chat.lastMessagePreview ?? ''}`;
      if (!matches(haystack)) continue;
      const projectLabel = chat.projectId ? projectNames.get(chat.projectId) : null;
      list.push({
        id: `chat:${chat.id}`,
        group: 'chats',
        label: chat.title || t('chat.untitled'),
        description: projectLabel ?? chat.lastMessagePreview ?? undefined,
        icon: <MessageSquare />,
        run: () => {
          close();
          setActiveChatId(chat.id);
          setActiveProjectId(chat.projectId);
          setMobileSidebarOpen(false);
        },
      });
    }

    if (needle && activeProjectId) {
      for (const match of fileSearchQuery.data?.matches ?? []) {
        list.push({
          id: `file:${match.path}`,
          group: 'files',
          label: match.path,
          icon: <FileText />,
          run: () => {
            close();
            useEditorStore.getState().openFile(match.path);
            useUiStore.getState().openRightTab('code');
            if (isMobile) setMobileRightOpen(true);
          },
        });
      }
    }
    return list;
  }, [
    activeProjectId,
    bottomVisible,
    chatsQuery.data,
    close,
    fileSearchQuery.data,
    focusSearch,
    isMobile,
    onNewChat,
    onOpenSettings,
    onOpenShortcuts,
    onOpenUsage,
    projectsQuery.data,
    query,
    rightVisible,
    setActiveChatId,
    setActiveProjectId,
    setBottomVisible,
    setMobileRightOpen,
    setMobileSidebarOpen,
    setRightVisible,
    setSidebarView,
    setSidebarVisible,
    settings.theme,
    sidebarVisible,
    t,
    toggleTheme,
  ]);

  const filteredGroups = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = (command: PaletteCommand): boolean => {
      if (command.group === 'files') return true;
      if (!needle) return true;
      const haystack = `${command.label}\n${command.description ?? ''}\n${command.keywords ?? ''}`.toLowerCase();
      return haystack.includes(needle);
    };
    return GROUP_ORDER.map((group) => {
      const items = commands.filter(
        (command) => command.group === group.id && matches(command),
      );
      const limit = needle ? 30 : group.id === 'chats' || group.id === 'projects' ? 8 : 20;
      return {
        ...group,
        items: group.id === 'files' ? items : items.slice(0, limit),
      };
    }).filter((group) => group.items.length > 0);
  }, [commands, query]);

  const flat = React.useMemo(
    () => filteredGroups.flatMap((group) => group.items),
    [filteredGroups],
  );

  React.useEffect(() => {
    if (activeIndex >= flat.length) setActiveIndex(flat.length > 0 ? flat.length - 1 : 0);
  }, [activeIndex, flat.length]);

  React.useEffect(() => {
    if (!open) return;
    const element = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    );
    element?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const runActive = () => {
    const command = flat[activeIndex];
    if (command) command.run();
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (flat.length > 0) setActiveIndex((current) => (current + 1) % flat.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length > 0) {
        setActiveIndex((current) => (current - 1 + flat.length) % flat.length);
      }
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      if (flat.length > 0) setActiveIndex(flat.length - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runActive();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[82vh] w-[calc(100vw-2rem)] max-w-[640px] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <DialogTitle className="text-sm">{t('commandPalette.title')}</DialogTitle>
          <DialogDescription className="text-[11px]">
            {t('commandPalette.description')}
          </DialogDescription>
        </DialogHeader>
        <div className="shrink-0 border-b border-border px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <Input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder={t('commandPalette.placeholder')}
              aria-label={t('commandPalette.placeholder')}
              className="h-8 pl-8 text-xs"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-2">
          {flat.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">
              {t('commandPalette.noMatches')}
            </p>
          ) : (
            <div className="space-y-3">
              {filteredGroups.map((group) => (
                <section key={group.id}>
                  <h3 className="mb-1 px-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {t(group.titleKey)}
                  </h3>
                  <div className="overflow-hidden rounded-md">
                    {group.items.map((command) => {
                      const index = flat.indexOf(command);
                      const active = index === activeIndex;
                      return (
                        <button
                          key={command.id}
                          type="button"
                          data-palette-index={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => command.run()}
                          className={`flex w-full items-center gap-2.5 px-2 py-1.5 text-left transition-colors [&_svg]:size-3.5 [&_svg]:shrink-0 ${
                            active
                              ? 'bg-accent/12 text-foreground'
                              : 'text-muted hover:bg-hover hover:text-foreground'
                          }`}
                        >
                          <span className={active ? 'text-accent' : undefined}>
                            {command.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">
                              {command.label}
                            </span>
                            {command.description ? (
                              <span className="mt-0.5 block truncate text-[10px] text-muted">
                                {command.description}
                              </span>
                            ) : null}
                          </span>
                          {command.id === `chat:${activeChatId}` ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-accent" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
              {query.trim() === '' && (chatsQuery.isLoading || projectsQuery.isLoading) ? (
                <section>
                  <h3 className="mb-1 px-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {t('commandPalette.section.chats')}
                  </h3>
                  <div className="space-y-1 px-1.5">
                    {[0, 1, 2].map((item) => (
                      <div key={item} className="h-7 animate-pulse rounded-md bg-hover" />
                    ))}
                  </div>
                </section>
              ) : null}
              {activeProjectId && query.trim() && !fileSearchQuery.isLoading ? (
                <p className="px-1.5 text-[10px] text-muted">
                  {t('commandPalette.filesHint')}
                </p>
              ) : null}
            </div>
          )}
        </div>
        <div className="shrink-0 border-t border-border bg-surface px-3 py-1.5 text-center text-[10px] text-muted">
          {t('commandPalette.hint')}
        </div>
      </DialogContent>
    </Dialog>
  );
}
