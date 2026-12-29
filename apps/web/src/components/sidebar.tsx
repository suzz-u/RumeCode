'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Command,
  FolderKanban,
  FolderTree,
  GitBranch,
  Keyboard,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  PanelLeftClose,
  Search,
  Settings,
  Sparkles,
  Star,
  UserRound,
  X,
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
  Tooltip,
} from '@rumecode/ui';
import type { AuthUserDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { useUiStore, type SidebarView } from '@/store/ui';
import { useToast } from './toast';
import { ChatListPanel } from './chat-list-panel';
import { ProjectsPanel } from './projects-panel';
import { FileExplorer } from './file-explorer';
import { GitPanel } from './git-panel';

export function Sidebar({
  user,
  onLogout,
  onOpenSettings,
  onOpenUsage,
  onOpenShortcuts,
  onOpenPalette,
  isMobile,
  onCloseMobile,
}: {
  user: AuthUserDto;
  onLogout: () => void;
  onOpenSettings: (section?: string) => void;
  onOpenUsage: () => void;
  onOpenShortcuts: () => void;
  onOpenPalette: () => void;
  isMobile: boolean;
  onCloseMobile: () => void;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const sidebarView = useUiStore((state) => state.sidebarView);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setSidebarVisible = useUiStore((state) => state.setSidebarVisible);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const [creatingChat, setCreatingChat] = React.useState(false);

  const newChat = async () => {
    setCreatingChat(true);
    try {
      const result = await api.createChat({ projectId: activeProjectId });
      setActiveChatId(result.chat.id);
      setSidebarView('chats');
      setMobileSidebarOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', result.chat.id] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setCreatingChat(false);
    }
  };

  const navItems: Array<{
    view: SidebarView;
    label: string;
    icon: React.ReactNode;
  }> = [
    { view: 'chats', label: t('sidebar.chats'), icon: <MessageSquare /> },
    { view: 'projects', label: t('sidebar.projects'), icon: <FolderKanban /> },
    { view: 'search', label: t('sidebar.search'), icon: <Search /> },
    { view: 'favorites', label: t('sidebar.favorites'), icon: <Star /> },
    { view: 'files', label: t('sidebar.files'), icon: <FolderTree /> },
    { view: 'git', label: t('sidebar.git'), icon: <GitBranch /> },
  ];

  const initials = user.username.slice(0, 2).toUpperCase();

  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-border bg-sidebar">
      <div className="flex h-11 items-center justify-between border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-white">
            <Sparkles className="size-3.5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-foreground">RumeCode</p>
            <p className="truncate text-[10px] text-muted">{t('sidebar.brandHint')}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip content={t('commandPalette.open')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={onOpenPalette}
              aria-label={t('commandPalette.open')}
            >
              <Command />
            </Button>
          </Tooltip>
          <Tooltip content={t('shortcuts.open')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={onOpenShortcuts}
              aria-label={t('shortcuts.open')}
            >
              <Keyboard />
            </Button>
          </Tooltip>
          <Tooltip content={isMobile ? t('common.close') : t('sidebar.collapse')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={() => {
                if (isMobile) onCloseMobile();
                else setSidebarVisible(false);
              }}
              aria-label={isMobile ? t('common.close') : t('sidebar.collapse')}
            >
              {isMobile ? <X /> : <PanelLeftClose />}
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="space-y-2 border-b border-border p-2.5">
        <Button className="w-full" onClick={() => void newChat()} disabled={creatingChat}>
          <MessageSquarePlus />
          {t('sidebar.newChat')}
        </Button>
        <div className="grid grid-cols-2 gap-1">
          {navItems.map((item) => {
            const active = sidebarView === item.view;
            return (
              <button
                key={item.view}
                type="button"
                onClick={() => setSidebarView(item.view)}
                className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-left text-[11px] transition-colors [&_svg]:size-3.5 [&_svg]:shrink-0 ${
                  active
                    ? 'bg-accent/12 text-accent'
                    : 'text-muted hover:bg-hover hover:text-foreground'
                }`}
                aria-pressed={active}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={onOpenUsage}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-foreground [&_svg]:size-3.5"
          >
            <BarChart3 />
            {t('sidebar.usage')}
          </button>
          <button
            type="button"
            onClick={() => onOpenSettings('general')}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-foreground [&_svg]:size-3.5"
          >
            <Settings />
            {t('sidebar.settings')}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {sidebarView === 'chats' ||
        sidebarView === 'search' ||
        sidebarView === 'favorites' ? (
          <ChatListPanel
            mode={
              sidebarView === 'favorites'
                ? 'favorites'
                : sidebarView === 'search'
                  ? 'search'
                  : 'chats'
            }
          />
        ) : null}
        {sidebarView === 'projects' ? <ProjectsPanel /> : null}
        {sidebarView === 'files' ? <FileExplorer /> : null}
        {sidebarView === 'git' ? <GitPanel /> : null}
      </div>

      <div className="border-t border-border p-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-hover text-[10px] font-semibold text-foreground">
                {initials || <UserRound className="size-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">{user.username}</span>
                <span className="block truncate text-[10px] text-muted">{t('sidebar.signedIn')}</span>
              </span>
              <span className="text-muted">⋯</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-52">
            <DropdownMenuLabel>{t('sidebar.account')}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => onOpenSettings('general')}>
              <Settings />
              {t('sidebar.settings')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenUsage}>
              <BarChart3 />
              {t('sidebar.usage')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onSelect={onLogout}>
              <LogOut />
              {t('auth.logout')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="mt-1.5 flex items-center justify-between px-2 text-[10px] text-muted">
          <span>{t('sidebar.server')}</span>
          <Badge variant="outline">{t('layout.local')}</Badge>
        </div>
      </div>
    </aside>
  );
}
