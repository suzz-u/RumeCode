'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  Copy,
  Download,
  GitBranch,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from '@rumecode/ui';
import type { ChatSummaryDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api, triggerBlobDownload } from '@/lib/api';
import { formatDateTime, formatTimeShort } from '@/lib/format';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { TextPromptDialog } from './text-prompt-dialog';

export function ChatListPanel({
  mode,
}: {
  mode: 'chats' | 'favorites' | 'search';
}) {
  const { t, settings, locale } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const activeChatId = useUiStore((state) => state.activeChatId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const searchFocusNonce = useUiStore((state) => state.searchFocusNonce);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = React.useState('');
  const debouncedQuery = useDebouncedValue(query, 250);
  const [renameChat, setRenameChat] = React.useState<ChatSummaryDto | null>(null);
  const [deleteChat, setDeleteChat] = React.useState<ChatSummaryDto | null>(null);

  React.useEffect(() => {
    if (mode !== 'search') return;
    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [mode, searchFocusNonce]);

  const chatsQuery = useQuery({
    queryKey: ['chats', { q: mode === 'search' ? debouncedQuery : undefined }],
    queryFn: () =>
      api.listChats({
        q: mode === 'search' ? debouncedQuery.trim() || undefined : undefined,
        limit: 200,
      }),
  });
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  });
  const projectName = React.useMemo(
    () => new Map((projectsQuery.data?.projects ?? []).map((project) => [project.id, project.name])),
    [projectsQuery.data],
  );

  const chats = React.useMemo(() => {
    const rows = chatsQuery.data?.chats ?? [];
    const filtered = mode === 'favorites' ? rows.filter((chat) => chat.pinned) : rows;
    const grouped = query.trim() && mode !== 'search'
      ? filtered.filter((chat) => {
          const search = query.trim().toLowerCase();
          return (
            chat.title.toLowerCase().includes(search) ||
            (chat.lastMessagePreview ?? '').toLowerCase().includes(search)
          );
        })
      : filtered;
    return grouped;
  }, [chatsQuery.data, mode, query]);

  const updateChat = async (chat: ChatSummaryDto, patch: Record<string, unknown>) => {
    try {
      await api.updateChat(chat.id, patch);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', chat.id] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const duplicateChat = async (chat: ChatSummaryDto, branch: boolean) => {
    try {
      const result = await api.duplicateChat(chat.id, branch);
      setActiveChatId(result.chat.id);
      setActiveProjectId(result.chat.projectId);
      setMobileSidebarOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', result.chat.id] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const exportChat = async (chat: ChatSummaryDto) => {
    try {
      const blob = await api.exportChat(chat.id, 'md');
      triggerBlobDownload(blob, `chat-${chat.id}.md`);
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const pinned = mode === 'search' ? [] : chats.filter((chat) => chat.pinned);
  const regular = mode === 'search' ? chats : chats.filter((chat) => !chat.pinned);
  const showPinnedSection = mode === 'chats' && pinned.length > 0;

  const renderChat = (chat: ChatSummaryDto) => {
    const active = chat.id === activeChatId;
    const projectLabel = chat.projectId ? projectName.get(chat.projectId) : null;
    return (
      <div
        key={chat.id}
        className={`group relative rounded-md border ${
          active
            ? 'border-accent/35 bg-accent/10'
            : 'border-transparent hover:border-border hover:bg-hover'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setActiveChatId(chat.id);
            setActiveProjectId(chat.projectId);
            setMobileSidebarOpen(false);
          }}
          className="flex w-full items-start gap-2 px-2.5 py-2 pr-8 text-left"
        >
          <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                {chat.title || t('chat.untitled')}
              </p>
              {chat.status === 'running' || chat.status === 'queued' ? (
                <span className="streaming-dot size-1.5 shrink-0 rounded-full bg-accent" />
              ) : chat.status === 'awaiting_approval' ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" />
              ) : chat.status === 'error' ? (
                <span className="size-1.5 shrink-0 rounded-full bg-destructive" />
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted">
              {chat.lastMessagePreview || projectLabel || t('chat.noMessages')}
            </p>
            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-muted">
              {projectLabel ? <Badge variant="neutral">{projectLabel}</Badge> : null}
              <span className="inline-flex items-center gap-1">
                <Clock className="size-2.5" />
                {settings.dateFormat === 'auto' && new Date(chat.updatedAt).toDateString() === new Date().toDateString()
                  ? formatTimeShort(chat.updatedAt, locale, settings.timezone)
                  : formatDateTime(chat.updatedAt, locale, settings.timezone, settings.dateFormat)}
              </span>
            </div>
          </div>
        </button>
        <div className="absolute right-1 top-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 data-[state=open]:opacity-100"
                aria-label={t('common.actions')}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void updateChat(chat, { pinned: !chat.pinned })}>
                {chat.pinned ? <PinOff /> : <Pin />}
                {chat.pinned ? t('chat.unpin') : t('chat.pin')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setRenameChat(chat)}>
                <Pencil />
                {t('chat.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateChat(chat, false)}>
                <Copy />
                {t('chat.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateChat(chat, true)}>
                <GitBranch />
                {t('chat.branch')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void exportChat(chat)}>
                <Download />
                {t('chat.export')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive"
                onSelect={() => setDeleteChat(chat)}
              >
                <Trash2 />
                {t('chat.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-border px-3 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <Input
            ref={searchInputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('sidebar.searchPlaceholder')}
            aria-label={t('sidebar.search')}
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {chatsQuery.isLoading ? (
          <div className="space-y-1.5">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="h-14 animate-pulse rounded-md bg-hover" />
            ))}
          </div>
        ) : null}
        {chatsQuery.isError ? (
          <div className="m-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
            {t('errors.network')}
          </div>
        ) : null}
        {!chatsQuery.isLoading && chats.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            {mode === 'favorites' ? (
              <Star className="mb-2 size-5 text-muted" />
            ) : (
              <MessageSquare className="mb-2 size-5 text-muted" />
            )}
            <p className="text-xs font-medium text-foreground">{t('sidebar.noChats')}</p>
            <p className="mt-1 text-[11px] text-muted">{t('sidebar.noChatsHint')}</p>
          </div>
        ) : null}
        {showPinnedSection ? (
          <>
            <p className="px-2 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wide text-muted">
              {t('sidebar.pinned')}
            </p>
            <div className="space-y-1">{pinned.map(renderChat)}</div>
            <p className="px-2 pb-1 pt-3 text-[10px] font-medium uppercase tracking-wide text-muted">
              {t('sidebar.recent')}
            </p>
          </>
        ) : null}
        <div className="space-y-1">{regular.map(renderChat)}</div>
      </div>

      <TextPromptDialog
        open={Boolean(renameChat)}
        onOpenChange={(open) => {
          if (!open) setRenameChat(null);
        }}
        title={t('chat.rename')}
        label={t('chat.rename')}
        initialValue={renameChat?.title ?? ''}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          if (renameChat) await api.updateChat(renameChat.id, { title: value });
          void queryClient.invalidateQueries({ queryKey: ['chats'] });
          void queryClient.invalidateQueries({ queryKey: ['chat', renameChat?.id] });
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteChat)}
        onOpenChange={(open) => {
          if (!open) setDeleteChat(null);
        }}
        title={t('chat.delete')}
        description={t('chat.deleteConfirm')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (!deleteChat) return;
          await api.deleteChat(deleteChat.id);
          if (activeChatId === deleteChat.id) setActiveChatId(null);
          void queryClient.invalidateQueries({ queryKey: ['chats'] });
          setDeleteChat(null);
        }}
      />
    </div>
  );
}
