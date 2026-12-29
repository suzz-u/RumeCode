'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import {
  Command,
  Keyboard,
  Loader2,
  Menu,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { Button, Tooltip } from '@rumecode/ui';
import type { AuthUserDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { useIsMobile } from '@/hooks/use-is-mobile';
import { api } from '@/lib/api';
import { useUiStore } from '@/store/ui';
import { BottomPanel } from './bottom-panel';
import { ChatPanel } from './chat-panel';
import { CommandPalette } from './command-palette';
import { RightPanel } from './right-panel';
import { Sidebar } from './sidebar';
import { StatusBar } from './status-bar';
import {
  SettingsDialog,
  isSettingsSection,
  type SettingsSection,
} from './settings-dialog';
import { UpdateBanner } from './update-banner';
import { UsageDialog } from './usage-dialog';
import { ShortcutsDialog } from './shortcuts-dialog';
import { useToast } from './toast';

function CollapsedSidebarRail({
  onOpenShortcuts,
  onOpenPalette,
}: {
  onOpenShortcuts: () => void;
  onOpenPalette: () => void;
}) {
  const { t } = useAppSettings();
  const setSidebarVisible = useUiStore((state) => state.setSidebarVisible);
  return (
    <div className="flex w-9 shrink-0 flex-col items-center gap-2 border-r border-border bg-sidebar py-2">
      <div className="flex size-6 items-center justify-center rounded-md bg-accent text-white">
        <Sparkles className="size-3" />
      </div>
      <Tooltip content={t('sidebar.expand')}>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={() => setSidebarVisible(true)}
          aria-label={t('sidebar.expand')}
        >
          <PanelLeftOpen />
        </Button>
      </Tooltip>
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
    </div>
  );
}

function MobileTopBar({
  creatingChat,
  onNewChat,
  onOpenShortcuts,
  onOpenPalette,
}: {
  creatingChat: boolean;
  onNewChat: () => void;
  onOpenShortcuts: () => void;
  onOpenPalette: () => void;
}) {
  const { t, settings } = useAppSettings();
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const setMobileRightOpen = useUiStore((state) => state.setMobileRightOpen);
  const bottomVisible = useUiStore((state) => state.bottomVisible);
  const setBottomVisible = useUiStore((state) => state.setBottomVisible);
  const openBottomTab = useUiStore((state) => state.openBottomTab);

  return (
    <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-sidebar px-2">
      <Tooltip content={t('layout.sidebar')}>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => setMobileSidebarOpen(true)}
          aria-label={t('layout.sidebar')}
        >
          <Menu />
        </Button>
      </Tooltip>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-accent text-white">
          <Sparkles className="size-3" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold tracking-tight text-foreground">
            RumeCode
          </span>
          <span className="block truncate text-[10px] leading-3 text-muted">
            {settings.workspaceName}
          </span>
        </span>
      </div>
      <Tooltip content={t('commandPalette.open')}>
        <Button
          variant="ghost"
          size="icon-sm"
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
          onClick={onOpenShortcuts}
          aria-label={t('shortcuts.open')}
        >
          <Keyboard />
        </Button>
      </Tooltip>
      <Tooltip content={t('sidebar.newChat')}>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onNewChat}
          disabled={creatingChat}
          aria-label={t('sidebar.newChat')}
        >
          {creatingChat ? <Loader2 className="animate-spin" /> : <Plus />}
        </Button>
      </Tooltip>
      <Tooltip content={t('layout.rightPanel')}>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => setMobileRightOpen(true)}
          aria-label={t('layout.rightPanel')}
        >
          <PanelRight />
        </Button>
      </Tooltip>
      <Tooltip content={t('layout.bottomPanel')}>
        <Button
          variant={bottomVisible ? 'secondary' : 'ghost'}
          size="icon-sm"
          onClick={() => {
            if (bottomVisible) setBottomVisible(false);
            else openBottomTab('terminal');
          }}
          aria-label={t('layout.bottomPanel')}
        >
          <Terminal />
        </Button>
      </Tooltip>
    </header>
  );
}

export function AppShell({
  user,
  onLogout,
}: {
  user: AuthUserDto;
  onLogout: () => void;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const sidebarVisible = useUiStore((state) => state.sidebarVisible);
  const rightVisible = useUiStore((state) => state.rightVisible);
  const bottomVisible = useUiStore((state) => state.bottomVisible);
  const sidebarSize = useUiStore((state) => state.sidebarSize);
  const rightSize = useUiStore((state) => state.rightSize);
  const bottomSize = useUiStore((state) => state.bottomSize);
  const setSidebarVisible = useUiStore((state) => state.setSidebarVisible);
  const setBottomVisible = useUiStore((state) => state.setBottomVisible);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const setSidebarSize = useUiStore((state) => state.setSidebarSize);
  const setRightSize = useUiStore((state) => state.setRightSize);
  const setBottomSize = useUiStore((state) => state.setBottomSize);
  const mobileSidebarOpen = useUiStore((state) => state.mobileSidebarOpen);
  const mobileRightOpen = useUiStore((state) => state.mobileRightOpen);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const setMobileRightOpen = useUiStore((state) => state.setMobileRightOpen);
  const focusSearch = useUiStore((state) => state.focusSearch);

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsSection, setSettingsSection] = React.useState<SettingsSection>('general');
  const [usageOpen, setUsageOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [creatingChat, setCreatingChat] = React.useState(false);

  const openSettings = React.useCallback((section?: string) => {
    if (isSettingsSection(section)) setSettingsSection(section);
    else setSettingsSection('general');
    setSettingsOpen(true);
  }, []);

  const openUsage = React.useCallback(() => setUsageOpen(true), []);
  const openShortcuts = React.useCallback(() => setShortcutsOpen(true), []);
  const openPalette = React.useCallback(() => setPaletteOpen(true), []);
  const closeMobileSidebar = React.useCallback(
    () => setMobileSidebarOpen(false),
    [setMobileSidebarOpen],
  );
  const closeMobileRight = React.useCallback(
    () => setMobileRightOpen(false),
    [setMobileRightOpen],
  );

  const newChat = React.useCallback(async () => {
    setCreatingChat(true);
    try {
      const result = await api.createChat({ projectId: activeProjectId });
      setActiveChatId(result.chat.id);
      setMobileSidebarOpen(false);
      setMobileRightOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setCreatingChat(false);
    }
  }, [activeProjectId, queryClient, setActiveChatId, setMobileRightOpen, setMobileSidebarOpen, t, toast]);

  React.useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      return (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('.xterm')) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (settingsOpen || usageOpen || shortcutsOpen || paletteOpen) return;
      if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (isEditableTarget(target)) return;
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        if (isEditableTarget(target)) return;
        event.preventDefault();
        setSidebarVisible(true);
        if (isMobile) setMobileSidebarOpen(true);
        setSidebarView('search');
        focusSearch();
        return;
      }
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key === 'o') {
        event.preventDefault();
        if (!creatingChat) void newChat();
        return;
      }
      if (event.shiftKey) return;
      if (key === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (key === ',' || event.code === 'Comma') {
        event.preventDefault();
        openSettings();
        return;
      }
      if (key === 'b') {
        event.preventDefault();
        if (isMobile) setMobileSidebarOpen(!mobileSidebarOpen);
        else setSidebarVisible(!sidebarVisible);
        return;
      }
      if (key === 'j') {
        event.preventDefault();
        setBottomVisible(!bottomVisible);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    bottomVisible,
    creatingChat,
    focusSearch,
    isMobile,
    mobileSidebarOpen,
    newChat,
    openSettings,
    paletteOpen,
    setBottomVisible,
    setMobileSidebarOpen,
    setSidebarView,
    setSidebarVisible,
    settingsOpen,
    shortcutsOpen,
    sidebarVisible,
    usageOpen,
  ]);

  const handleSidebarLayout = React.useCallback(
    (sizes: number[]) => {
      const size = sizes[0];
      if (typeof size === 'number' && Number.isFinite(size)) setSidebarSize(size);
    },
    [setSidebarSize],
  );
  const handleMiddleLayout = React.useCallback(
    (sizes: number[]) => {
      const size = sizes[1];
      if (typeof size === 'number' && Number.isFinite(size)) setRightSize(size);
    },
    [setRightSize],
  );
  const handleMainLayout = React.useCallback(
    (sizes: number[]) => {
      const size = sizes[1];
      if (typeof size === 'number' && Number.isFinite(size)) setBottomSize(size);
    },
    [setBottomSize],
  );

  const chat = (
    <ChatPanel onOpenSettings={openSettings} onOpenUsage={openUsage} />
  );

  const middleRow = rightVisible ? (
    <PanelGroup direction="horizontal" className="h-full min-h-0" onLayout={handleMiddleLayout}>
      <Panel minSize={30} className="min-h-0 min-w-0">
        {chat}
      </Panel>
      {rightVisible ? <PanelResizeHandle className="panel-handle" /> : null}
      {rightVisible ? (
        <Panel
          defaultSize={rightSize}
          minSize={20}
          maxSize={60}
          className="min-h-0 min-w-0"
        >
          <RightPanel />
        </Panel>
      ) : null}
    </PanelGroup>
  ) : (
    <div className="flex h-full min-h-0 min-w-0 flex-1">{chat}</div>
  );

  const mainColumn = bottomVisible ? (
    <PanelGroup direction="vertical" className="h-full min-h-0" onLayout={handleMainLayout}>
      <Panel minSize={25} className="min-h-0">
        {middleRow}
      </Panel>
      <PanelResizeHandle className="panel-handle" />
      <Panel
        defaultSize={bottomSize}
        minSize={15}
        maxSize={65}
        className="min-h-0"
      >
        <BottomPanel />
      </Panel>
    </PanelGroup>
  ) : (
    <div className="flex h-full min-h-0 min-w-0 flex-1">{middleRow}</div>
  );

  const dialogs = (
    <>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        section={settingsSection}
        onSectionChange={setSettingsSection}
        user={user}
        onLogout={onLogout}
      />
      <UsageDialog open={usageOpen} onOpenChange={setUsageOpen} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNewChat={() => void newChat()}
        onOpenSettings={openSettings}
        onOpenUsage={openUsage}
        onOpenShortcuts={openShortcuts}
      />
    </>
  );

  if (isMobile) {
    return (
      <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
        <MobileTopBar
          creatingChat={creatingChat}
          onNewChat={() => void newChat()}
          onOpenShortcuts={openShortcuts}
          onOpenPalette={openPalette}
        />
        <UpdateBanner onOpenDetails={() => openSettings('about')} />
        <div className="flex min-h-0 flex-1 flex-col">{chat}</div>
        <StatusBar isMobile />

        {mobileSidebarOpen ? (
          <>
            <button
              type="button"
              className="fixed inset-0 z-40 bg-black/60"
              onClick={closeMobileSidebar}
              aria-label={t('common.close')}
            />
            <div className="fixed inset-y-0 left-0 z-50 w-[86vw] max-w-sm shadow-2xl">
              <Sidebar
                user={user}
                onLogout={onLogout}
                onOpenSettings={openSettings}
                onOpenUsage={openUsage}
                onOpenShortcuts={openShortcuts}
                onOpenPalette={openPalette}
                isMobile
                onCloseMobile={closeMobileSidebar}
              />
            </div>
          </>
        ) : null}

        {mobileRightOpen ? (
          <>
            <button
              type="button"
              className="fixed inset-0 z-40 bg-black/60"
              onClick={closeMobileRight}
              aria-label={t('common.close')}
            />
            <div className="fixed inset-y-0 right-0 z-50 w-[94vw] max-w-3xl shadow-2xl">
              <RightPanel />
            </div>
          </>
        ) : null}

        {bottomVisible ? (
          <div className="fixed inset-x-0 bottom-0 z-50 h-[68dvh] border-t border-border bg-surface shadow-2xl">
            <BottomPanel />
          </div>
        ) : null}

        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
      <UpdateBanner onOpenDetails={() => openSettings('about')} />
      <div className="flex min-h-0 flex-1">
        {sidebarVisible ? (
          <PanelGroup
            direction="horizontal"
            className="h-full min-h-0 w-full"
            onLayout={handleSidebarLayout}
          >
            <Panel
              defaultSize={sidebarSize}
              minSize={14}
              maxSize={34}
              className="min-h-0"
            >
              <Sidebar
                user={user}
                onLogout={onLogout}
                onOpenSettings={openSettings}
                onOpenUsage={openUsage}
                onOpenShortcuts={openShortcuts}
                onOpenPalette={openPalette}
                isMobile={false}
                onCloseMobile={closeMobileSidebar}
              />
            </Panel>
            <PanelResizeHandle className="panel-handle" />
            <Panel minSize={30} className="min-h-0 min-w-0">
              {mainColumn}
            </Panel>
          </PanelGroup>
        ) : (
          <>
            <CollapsedSidebarRail
              onOpenShortcuts={openShortcuts}
              onOpenPalette={openPalette}
            />
            <div className="flex min-h-0 min-w-0 flex-1">{mainColumn}</div>
          </>
        )}
      </div>
      <StatusBar isMobile={false} />
      {dialogs}
    </div>
  );
}
