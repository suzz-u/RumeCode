'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  Check,
  ChevronDown,
  Coins,
  Copy,
  Download,
  FolderKanban,
  GitBranch,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Skeleton,
  Tooltip,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import type { AgentMode, ChatStatus, ToolCallDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { useChatEvents } from '@/hooks/use-chat-events';
import { api, ApiClientError, triggerBlobDownload } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { formatCost } from '@/lib/format';
import { useEditorStore } from '@/store/editor';
import { useLiveStore } from '@/store/live';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { Composer, SLASH_COMMANDS } from './composer';
import { ChatMessageItem } from './chat-message-item';
import { ModelPickerDialog } from './model-picker-dialog';
import { ConfirmDialog } from './confirm-dialog';
import { TextPromptDialog } from './text-prompt-dialog';

const CHAT_STATUS_KEYS: Record<ChatStatus, MessageKey> = {
  idle: 'status.idle',
  queued: 'status.queued',
  running: 'status.running',
  awaiting_approval: 'status.awaiting_approval',
  paused: 'status.paused',
  error: 'status.error',
};

const MODE_KEYS: Record<
  AgentMode,
  { label: MessageKey; description: MessageKey; short: MessageKey }
> = {
  ask: { label: 'modes.ask.label', description: 'modes.ask.description', short: 'modes.ask.short' },
  plan: { label: 'modes.plan.label', description: 'modes.plan.description', short: 'modes.plan.short' },
  agent: { label: 'modes.agent.label', description: 'modes.agent.description', short: 'modes.agent.short' },
  auto: { label: 'modes.auto.label', description: 'modes.auto.description', short: 'modes.auto.short' },
};

function statusVariant(status: ChatStatus): 'neutral' | 'default' | 'warning' | 'success' | 'destructive' {
  if (status === 'running' || status === 'queued') return 'default';
  if (status === 'awaiting_approval') return 'warning';
  if (status === 'error') return 'destructive';
  if (status === 'idle') return 'success';
  return 'neutral';
}

export function ChatPanel({
  onOpenSettings,
  onOpenUsage,
}: {
  onOpenSettings: (section?: string) => void;
  onOpenUsage: () => void;
}) {
  const { t, settings, locale } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const activeChatId = useUiStore((state) => state.activeChatId);
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const setActiveChatId = useUiStore((state) => state.setActiveChatId);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const openRightTab = useUiStore((state) => state.openRightTab);
  const selection = useEditorStore((state) => state.selection);

  useChatEvents(activeChatId);

  const [sending, setSending] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const [resuming, setResuming] = React.useState(false);
  const [regenerating, setRegenerating] = React.useState(false);
  const [compactingChatId, setCompactingChatId] = React.useState<string | null>(null);
  const [approvingAll, setApprovingAll] = React.useState(false);
  const [creatingChat, setCreatingChat] = React.useState(false);
  const [pickModelOpen, setPickModelOpen] = React.useState(false);
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [clearOpen, setClearOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [costLimitOpen, setCostLimitOpen] = React.useState(false);
  const [costLimitDraft, setCostLimitDraft] = React.useState('');
  const [costLimitError, setCostLimitError] = React.useState<string | null>(null);
  const [savingCostLimit, setSavingCostLimit] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const stickRef = React.useRef(true);
  const [stickToBottom, setStickToBottom] = React.useState(true);

  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    staleTime: 15_000,
  });
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
    staleTime: 15_000,
  });
  const chatQuery = useQuery({
    queryKey: ['chat', activeChatId],
    queryFn: () => api.getChat(activeChatId!),
    enabled: Boolean(activeChatId),
  });

  React.useEffect(() => {
    if (
      activeChatId &&
      chatQuery.error instanceof ApiClientError &&
      chatQuery.error.status === 404
    ) {
      setActiveChatId(null);
    }
  }, [activeChatId, chatQuery.error, setActiveChatId]);

  const chat = chatQuery.data;
  const projects = projectsQuery.data?.projects ?? [];
  const models = modelsQuery.data?.models ?? [];
  const project = projects.find((item) => item.id === chat?.projectId) ?? null;
  const effectiveModelId = chat?.modelId ?? project?.defaultModelId ?? settings.defaultModelId;
  const effectiveModel = models.find((model) => model.id === effectiveModelId) ?? null;
  const modelReady = Boolean(effectiveModel && effectiveModel.provider.enabled);
  const mode = (chat?.mode ?? 'ask') as AgentMode;
  const pendingApprovals = (chat?.toolCalls ?? []).filter(
    (call): call is ToolCallDto => call.status === 'pending_approval',
  );
  const visibleMessages = React.useMemo(
    () =>
      (chat?.messages ?? []).filter(
        (message) => message.role === 'user' || message.role === 'assistant',
      ),
    [chat?.messages],
  );
  const lastAssistantId = React.useMemo(() => {
    for (let index = visibleMessages.length - 1; index >= 0; index -= 1) {
      if (visibleMessages[index]?.role === 'assistant') return visibleMessages[index]!.id;
    }
    return null;
  }, [visibleMessages]);
  const isRunning = chat?.status === 'running' || chat?.status === 'queued';
  const blocked = chat?.status === 'paused' || chat?.status === 'awaiting_approval';
  const compacting = compactingChatId !== null && compactingChatId === activeChatId;

  const showError = React.useCallback(
    (error: unknown, titleKey: MessageKey = 'errors.generic') => {
      let description = error instanceof Error ? error.message : t('errors.generic');
      if (error instanceof ApiClientError) {
        const key = errorTranslationKey(error.code) as MessageKey;
        const translated = t(key);
        if (key !== 'errors.generic') description = translated;
        if (error.code === 'VALIDATION_ERROR' && error.details) description = error.details;
        else if (key === 'errors.generic' && error.message) description = error.message;
      }
      toast({ title: t(titleKey), description, variant: 'error' });
    },
    [t, toast],
  );

  const refreshChat = React.useCallback(() => {
    if (!activeChatId) return;
    void queryClient.invalidateQueries({ queryKey: ['chat', activeChatId] });
    void queryClient.invalidateQueries({ queryKey: ['chats'] });
  }, [activeChatId, queryClient]);

  const patchChat = async (patch: Record<string, unknown>) => {
    if (!activeChatId) return;
    try {
      await api.updateChat(activeChatId, patch);
      if (Object.prototype.hasOwnProperty.call(patch, 'projectId')) {
        setActiveProjectId((patch.projectId as string | null) ?? null);
      }
      refreshChat();
    } catch (error) {
      showError(error);
    }
  };

  const openCostLimit = () => {
    setCostLimitDraft(
      chat?.maxCostUsd !== null && chat?.maxCostUsd !== undefined
        ? String(chat.maxCostUsd)
        : '',
    );
    setCostLimitError(null);
    setCostLimitOpen(true);
  };

  const saveCostLimit = async (value: number | null) => {
    if (!activeChatId) return;
    setSavingCostLimit(true);
    setCostLimitError(null);
    try {
      await api.updateChat(activeChatId, { maxCostUsd: value });
      await queryClient.invalidateQueries({ queryKey: ['chat', activeChatId] });
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      setCostLimitOpen(false);
      toast({
        title: value === null ? t('chat.costLimitCleared') : t('chat.costLimitSaved'),
        variant: 'success',
      });
    } catch (error) {
      setCostLimitError(error instanceof Error ? error.message : t('errors.generic'));
      showError(error, 'chat.costLimitSaveFailed');
    } finally {
      setSavingCostLimit(false);
    }
  };

  const submitCostLimit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = costLimitDraft.trim();
    let value: number | null = null;
    if (trimmed !== '') {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
        setCostLimitError(t('chat.costLimitInvalid'));
        return;
      }
      value = parsed;
    }
    void saveCostLimit(value);
  };

  const createChat = async (projectId: string | null) => {
    setCreatingChat(true);
    try {
      const result = await api.createChat({ projectId });
      setActiveChatId(result.chat.id);
      if (projectId) setActiveProjectId(projectId);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', result.chat.id] });
    } catch (error) {
      showError(error);
    } finally {
      setCreatingChat(false);
    }
  };

  const send = async (
    content: string,
    attachments: Parameters<typeof api.sendMessage>[1]['attachments'],
    selectionContext?: { path: string; text: string },
  ) => {
    if (!activeChatId) return;
    setSending(true);
    try {
      await api.sendMessage(activeChatId, {
        content,
        attachments,
        selectionContext,
      });
      useLiveStore.getState().clearUsage(activeChatId);
      stickRef.current = true;
      setStickToBottom(true);
      void queryClient.invalidateQueries({ queryKey: ['chat', activeChatId] });
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
    } catch (error) {
      showError(error);
      throw error;
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    if (!activeChatId) return;
    setStopping(true);
    try {
      await api.stopChat(activeChatId);
    } catch (error) {
      showError(error);
    } finally {
      setStopping(false);
    }
  };

  const resume = async () => {
    if (!activeChatId) return;
    setResuming(true);
    try {
      await api.resumeChat(activeChatId);
      refreshChat();
    } catch (error) {
      showError(error);
    } finally {
      setResuming(false);
    }
  };

  const regenerate = async () => {
    if (!activeChatId) return;
    setRegenerating(true);
    try {
      await api.regenerateChat(activeChatId);
      refreshChat();
    } catch (error) {
      showError(error);
    } finally {
      setRegenerating(false);
    }
  };

  const approveAll = async (decision: 'approve' | 'deny') => {
    if (!activeChatId) return;
    setApprovingAll(true);
    try {
      await api.approveAll(activeChatId, decision);
      refreshChat();
    } catch (error) {
      showError(error);
    } finally {
      setApprovingAll(false);
    }
  };

  const duplicateChat = async (branch: boolean) => {
    if (!activeChatId) return;
    try {
      const result = await api.duplicateChat(activeChatId, branch);
      setActiveChatId(result.chat.id);
      setActiveProjectId(result.chat.projectId);
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', result.chat.id] });
    } catch (error) {
      showError(error);
    }
  };

  const exportChat = async () => {
    if (!activeChatId) return;
    try {
      const blob = await api.exportChat(activeChatId, 'md');
      triggerBlobDownload(blob, `chat-${activeChatId}.md`);
    } catch (error) {
      showError(error, 'errors.exportFailed');
    }
  };

  const compactConversation = async () => {
    if (!activeChatId || compactingChatId === activeChatId) return;
    const chatId = activeChatId;
    setCompactingChatId(chatId);
    try {
      const result = await api.compactChat(chatId);
      void queryClient.invalidateQueries({ queryKey: ['chat', chatId] });
      void queryClient.invalidateQueries({ queryKey: ['chats'] });
      toast({
        title: t('chat.compacted'),
        description: t('chat.compactedCount', { count: result.compactedMessages }),
        variant: 'success',
      });
    } catch (error) {
      showError(error, 'chat.compactFailed');
    } finally {
      setCompactingChatId((current) => (current === chatId ? null : current));
    }
  };

  const runSlashCommand = (command: string) => {
    const clean = command.toLowerCase();
    if (clean === 'help') {
      setHelpOpen(true);
      return;
    }
    if (clean === 'new') {
      void createChat(chat?.projectId ?? null);
      return;
    }
    if (clean === 'clear') {
      setClearOpen(true);
      return;
    }
    if (clean === 'compact') {
      void compactConversation();
      return;
    }
    if (clean === 'model') {
      setPickModelOpen(true);
      return;
    }
    if (clean === 'provider') {
      onOpenSettings('providers');
      return;
    }
    if (clean === 'usage') {
      onOpenUsage();
      return;
    }
    if (clean === 'settings') {
      onOpenSettings('general');
      return;
    }
    if (clean === 'status') {
      toast({
        title: t('layout.statusBar'),
        description: `${t(CHAT_STATUS_KEYS[(chat?.status ?? 'idle') as ChatStatus])} · ${
          effectiveModel?.displayName ?? t('chat.modelNone')
        }`,
        variant: 'info',
      });
      return;
    }
    if (clean === 'plan' || clean === 'agent' || clean === 'ask') {
      void patchChat({ mode: clean });
      return;
    }
    if (clean === 'diff') {
      openRightTab('diff');
      return;
    }
    if (clean === 'export') {
      void exportChat();
      return;
    }
    if (clean === 'redo') {
      toast({ title: t('common.unavailable'), description: '/redo', variant: 'info' });
      return;
    }
    if (clean === 'undo') {
      const checkpoint = chat?.checkpoints.find((item) => !item.restoredAt) ?? chat?.checkpoints[0];
      if (!chat?.projectId || !checkpoint) {
        toast({ title: t('panels.info.noCheckpoints'), variant: 'warning' });
        return;
      }
      void (async () => {
        try {
          const result = await api.restoreCheckpoint(chat.projectId!, checkpoint.id);
          useEditorStore.getState().clearAll();
          void queryClient.invalidateQueries({ queryKey: ['tree', chat.projectId] });
          void queryClient.invalidateQueries({ queryKey: ['file', chat.projectId] });
          void queryClient.invalidateQueries({ queryKey: ['git', chat.projectId] });
          void queryClient.invalidateQueries({ queryKey: ['project-checkpoints', chat.projectId] });
          toast({
            title: t('panels.info.checkpointRestored'),
            description:
              result.conflicts.length > 0
                ? t('panels.info.checkpointConflicts', { count: result.conflicts.length })
                : t('panels.info.checkpointRestoredFiles', { count: result.restoredFiles }),
            variant: result.conflicts.length > 0 ? 'warning' : 'success',
          });
        } catch (error) {
          showError(error);
        }
      })();
      return;
    }
    if (clean === 'review' || clean === 'init') {
      if (!activeChatId) return;
      const prompt =
        clean === 'review'
          ? 'Review the current changes. Identify bugs, regressions, security issues, and missing tests. Do not modify files.'
          : 'Analyze this project and create or update AGENTS.md with build, test, lint, architecture, and coding conventions. Do not change application code.';
      void (async () => {
        try {
          await api.updateChat(activeChatId, { mode: clean === 'review' ? 'plan' : 'agent' });
          await send(prompt, [], undefined);
          refreshChat();
        } catch {
          // send() already reported the error.
        }
      })();
      return;
    }
    toast({
      title: t('chat.slash.noMatches'),
      description: `/${command}`,
      variant: 'warning',
    });
  };

  React.useEffect(() => {
    if (!stickRef.current) return;
    const frame = requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollTop = element.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [activeChatId, visibleMessages, chat?.toolCalls.length]);

  if (!activeChatId) {
    return (
      <section className="flex h-full min-h-0 flex-col bg-background">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-4 flex size-10 items-center justify-center rounded-lg border border-border bg-surface text-accent">
            <MessageSquarePlus className="size-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {t('chat.emptyTitle')}
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-6 text-muted">{t('chat.emptyBody')}</p>
          <Button className="mt-5" onClick={() => void createChat(activeProjectId)} disabled={creatingChat}>
            {creatingChat ? <Loader2 className="animate-spin" /> : <MessageSquarePlus />}
            {t('sidebar.newChat')}
          </Button>
        </div>
      </section>
    );
  }

  if (chatQuery.isLoading) {
    return (
      <section className="flex h-full min-h-0 flex-col bg-background">
        <div className="flex h-11 items-center gap-2 border-b border-border px-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="ml-auto h-7 w-24" />
        </div>
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 p-4">
          <Skeleton className="ml-auto h-16 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </section>
    );
  }

  if (chatQuery.isError || !chat) {
    return (
      <section className="flex h-full min-h-0 flex-col items-center justify-center bg-background px-6 text-center">
        <p className="text-sm font-medium text-foreground">{t('errors.generic')}</p>
        <p className="mt-1 text-xs text-muted">
          {chatQuery.error instanceof Error ? chatQuery.error.message : t('errors.network')}
        </p>
        <Button className="mt-3" variant="outline" onClick={() => void chatQuery.refetch()}>
          <RefreshCw />
          {t('common.retry')}
        </Button>
      </section>
    );
  }

  const chatUsageCostUsd = chat.usage?.costUsd ?? 0;
  const chatCostLimitReached =
    chat.maxCostUsd !== null && chatUsageCostUsd >= chat.maxCostUsd;

  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-2.5 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 max-w-[150px] shrink-0 px-2"
                aria-label={t('chat.project')}
              >
                <FolderKanban />
                <span className="truncate">{project?.name ?? t('chat.noProject')}</span>
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
              <DropdownMenuLabel>{t('sidebar.projects')}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => {
                  void patchChat({ projectId: null });
                }}
              >
                {!chat.projectId ? <Check /> : <span className="size-4" />}
                {t('chat.noProject')}
              </DropdownMenuItem>
              {projects.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  onSelect={() => {
                    if (chat.projectId !== item.id) void patchChat({ projectId: item.id });
                  }}
                >
                  {chat.projectId === item.id ? <Check /> : <span className="size-4" />}
                  <span className="truncate">{item.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Tooltip content={t('chat.rename')}>
            <button
              type="button"
              onClick={() => setRenameOpen(true)}
              className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-hover"
            >
              <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                {chat.title || t('chat.untitled')}
              </span>
              <Pencil className="size-3 shrink-0 text-muted" />
            </button>
          </Tooltip>
          {chat.status !== 'idle' ? (
            <Badge variant={statusVariant(chat.status)}>{t(CHAT_STATUS_KEYS[chat.status])}</Badge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="hidden sm:flex">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-7" disabled={isRunning}>
                  {t(MODE_KEYS[mode].label)}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>{t('modes.switch')}</DropdownMenuLabel>
                {(Object.keys(MODE_KEYS) as AgentMode[]).map((value) => (
                  <DropdownMenuItem
                    key={value}
                    onSelect={() => void patchChat({ mode: value })}
                    className="items-start py-2"
                  >
                    <span className="mt-0.5 shrink-0">
                      {mode === value ? <Check /> : <span className="size-4" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-foreground">
                        {t(MODE_KEYS[value].label)}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-4 text-muted">
                        {t(MODE_KEYS[value].description)}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <Tooltip
            content={
              chat.modelId
                ? t('chat.model')
                : `${t('chat.model')} · ${t('chat.modelDefault')}`
            }
          >
            <Button
              variant="outline"
              size="sm"
              className="h-7 max-w-[180px]"
              onClick={() => setPickModelOpen(true)}
              disabled={isRunning}
            >
              <span className="truncate">
                {effectiveModel?.displayName ?? t('chat.modelNone')}
              </span>
            </Button>
          </Tooltip>

          <div className="hidden sm:flex">
            <Tooltip content={chat.pinned ? t('chat.unpin') : t('chat.pin')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => void patchChat({ pinned: !chat.pinned })}
                aria-label={chat.pinned ? t('chat.unpin') : t('chat.pin')}
              >
                {chat.pinned ? <PinOff /> : <Pin />}
              </Button>
            </Tooltip>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t('common.actions')}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
                <Pencil />
                {t('chat.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateChat(false)}>
                <Copy />
                {t('chat.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateChat(true)}>
                <GitBranch />
                {t('chat.branch')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void exportChat()}>
                <Download />
                {t('chat.export')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void compactConversation()} disabled={compacting}>
                {compacting ? <Loader2 className="animate-spin" /> : <Minimize2 />}
                {compacting ? t('chat.compacting') : t('chat.compact')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openCostLimit()}>
                <Coins />
                {t('chat.costLimit')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setClearOpen(true)}>
                <RefreshCw />
                {t('chat.clear')}
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onSelect={() => setDeleteOpen(true)}>
                <Trash2 />
                {t('chat.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {chat.maxCostUsd !== null ? (
        <div
          className={`flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 text-[11px] ${
            chatCostLimitReached
              ? 'bg-destructive/5 text-destructive'
              : 'bg-surface text-muted'
          }`}
        >
          <Coins className="size-3.5 shrink-0" />
          <span>
            {t('chat.costLimitUsage', {
              used: formatCost(chatUsageCostUsd, locale),
              limit: formatCost(chat.maxCostUsd, locale),
            })}
          </span>
        </div>
      ) : null}

      {compacting ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-1.5 text-[11px] text-muted">
          <Loader2 className="size-3.5 animate-spin text-accent" />
          <span>{t('chat.compacting')}</span>
        </div>
      ) : null}

      {chat.tasks.length > 0 ? (
        <button
          type="button"
          onClick={() => openRightTab('tasks')}
          className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-background px-3 py-1.5 text-left text-[11px] hover:bg-hover"
        >
          <ListChecks className="size-3.5 shrink-0 text-accent" />
          <span className="shrink-0 font-medium text-foreground">{t('chat.plan')}</span>
          <Badge variant="outline">
            {chat.tasks.filter((task) => task.status === 'completed').length}/{chat.tasks.length}
          </Badge>
          <span className="truncate text-muted">
            {chat.tasks.find((task) => task.status === 'in_progress')?.title ??
              chat.tasks.find((task) => task.status === 'pending')?.title ??
              ''}
          </span>
        </button>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            const nearBottom =
              element.scrollHeight - element.scrollTop - element.clientHeight < 120;
            stickRef.current = nearBottom;
            setStickToBottom(nearBottom);
          }}
          className="h-full overflow-y-auto px-3 py-2 sm:px-6"
        >
          <div className="mx-auto w-full max-w-4xl">
            {visibleMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <h2 className="text-xl font-semibold tracking-tight text-foreground">
                  {t('chat.emptyTitle')}
                </h2>
                <p className="mt-2 max-w-lg text-sm leading-6 text-muted">
                  {t('chat.emptyBody')}
                </p>
              </div>
            ) : null}
            {visibleMessages.map((message) => (
              <ChatMessageItem
                key={message.id}
                message={message}
                toolCalls={chat.toolCalls.filter((toolCall) => toolCall.messageId === message.id)}
                chatId={activeChatId}
                projectId={chat.projectId}
                isLastAssistant={message.id === lastAssistantId}
                onRegenerate={() => void regenerate()}
                regenerating={regenerating}
              />
            ))}
          </div>
        </div>
        {!stickToBottom && visibleMessages.length > 0 ? (
          <Button
            variant="outline"
            size="icon-sm"
            className="absolute bottom-3 right-4 size-8 shadow-lg"
            onClick={() => {
              stickRef.current = true;
              setStickToBottom(true);
              const element = scrollRef.current;
              if (element) element.scrollTop = element.scrollHeight;
            }}
            aria-label={t('chat.scrollToBottom')}
          >
            <ArrowDown />
          </Button>
        ) : null}
      </div>

      {!modelReady ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-warning/25 bg-warning/5 px-3 py-2 text-xs">
          <span className="text-warning">{t('chat.noModelWarning')}</span>
          <Button variant="outline" size="sm" className="h-7" onClick={() => setPickModelOpen(true)}>
            {t('chat.model')}
          </Button>
        </div>
      ) : null}

      {chat.status === 'paused' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-medium text-foreground">{t('chat.paused')}</p>
            {chat.errorCode === 'API_RESTARTED' ? (
              <p className="mt-0.5 break-words text-destructive">{t('errors.apiRestarted')}</p>
            ) : chat.errorMessage ? (
              <p className="mt-0.5 break-words text-destructive">{chat.errorMessage}</p>
            ) : null}
          </div>
          <Button size="sm" className="h-7" onClick={() => void resume()} disabled={resuming}>
            {resuming ? <Loader2 className="animate-spin" /> : <Play />}
            {t('chat.resume')}
          </Button>
        </div>
      ) : null}

      {chat.status === 'error' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-destructive/30 bg-destructive/5 px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-medium text-destructive">
              {chat.errorCode === 'COST_LIMIT' ? t('errors.costLimit') : t('chat.error')}
            </p>
            {chat.errorMessage ? <p className="mt-0.5 break-words text-muted">{chat.errorMessage}</p> : null}
          </div>
          <Button size="sm" variant="outline" className="h-7" onClick={() => void resume()} disabled={resuming}>
            {resuming ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {t('common.retry')}
          </Button>
        </div>
      ) : null}

      {chat.status === 'awaiting_approval' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-warning/30 bg-warning/5 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-warning" />
            <div>
              <p className="font-medium text-warning">{t('chat.awaitingApproval')}</p>
              <p className="mt-0.5 text-muted">
                {t('chat.toolApprovals')} · {pendingApprovals.length}
              </p>
            </div>
          </div>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              disabled={approvingAll || pendingApprovals.length === 0}
              onClick={() => void approveAll('deny')}
            >
              <X />
              {t('chat.deny')}
            </Button>
            <Button
              size="sm"
              className="h-7"
              disabled={approvingAll || pendingApprovals.length === 0}
              onClick={() => void approveAll('approve')}
            >
              {approvingAll ? <Loader2 className="animate-spin" /> : <Check />}
              {t('chat.approveAllSafe')}
            </Button>
          </div>
        </div>
      ) : null}

      <Composer
        chat={chat}
        projectId={chat.projectId}
        modelReady={modelReady}
        visionEnabled={effectiveModel?.vision ?? false}
        sending={sending}
        stopping={stopping}
        onSend={send}
        onStop={() => void stop()}
        onSlashCommand={runSlashCommand}
        onPickModel={() => setPickModelOpen(true)}
      />

      <ModelPickerDialog
        open={pickModelOpen}
        onOpenChange={setPickModelOpen}
        models={models}
        selectedModelId={chat.modelId}
        onSelect={(modelId) => void patchChat({ modelId })}
        allowDefault
      />
      <TextPromptDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title={t('chat.rename')}
        label={t('chat.rename')}
        initialValue={chat.title}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (title) => {
          await api.updateChat(activeChatId, { title });
          refreshChat();
        }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('chat.delete')}
        description={t('chat.deleteConfirm')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          try {
            await api.deleteChat(activeChatId);
            setActiveChatId(null);
            void queryClient.invalidateQueries({ queryKey: ['chats'] });
            setDeleteOpen(false);
          } catch (error) {
            showError(error);
          }
        }}
      />
      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title={t('chat.clear')}
        description={t('chat.clearConfirm')}
        confirmLabel={t('common.clear')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          try {
            await api.clearChat(activeChatId);
            useLiveStore.getState().clearUsage(activeChatId);
            refreshChat();
            setClearOpen(false);
          } catch (error) {
            showError(error);
          }
        }}
      />
      <Dialog
        open={costLimitOpen}
        onOpenChange={(next) => {
          if (!savingCostLimit) setCostLimitOpen(next);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('chat.costLimitTitle')}</DialogTitle>
            <DialogDescription>{t('chat.costLimitDescription')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCostLimit}>
            <div className="mt-4 grid gap-1.5">
              <Label htmlFor="chat-cost-limit">{t('chat.costLimitLabel')}</Label>
              <Input
                id="chat-cost-limit"
                type="number"
                inputMode="decimal"
                min={0}
                max={1_000_000}
                step="0.0001"
                value={costLimitDraft}
                placeholder={t('chat.costLimitPlaceholder')}
                onChange={(event) => {
                  setCostLimitDraft(event.target.value);
                  setCostLimitError(null);
                }}
                disabled={savingCostLimit}
                autoFocus
              />
              <p className="text-[11px] leading-4 text-muted">{t('chat.costLimitHint')}</p>
              {costLimitError ? (
                <p className="text-[11px] text-destructive">{costLimitError}</p>
              ) : null}
            </div>
            <DialogFooter className="mt-4">
              {chat.maxCostUsd !== null ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void saveCostLimit(null)}
                  disabled={savingCostLimit}
                >
                  {t('chat.costLimitClear')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                onClick={() => setCostLimitOpen(false)}
                disabled={savingCostLimit}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={savingCostLimit}>
                {savingCostLimit ? <Loader2 className="animate-spin" /> : null}
                {savingCostLimit ? t('app.saving') : t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('chat.slash.title')}</DialogTitle>
            <DialogDescription>{t('chat.placeholder')}</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[55vh] grid-cols-2 gap-1 overflow-y-auto">
            {SLASH_COMMANDS.map((command) => (
              <button
                key={command}
                type="button"
                onClick={() => {
                  setHelpOpen(false);
                  runSlashCommand(command);
                }}
                className="rounded px-2 py-1.5 text-left font-mono text-xs text-muted hover:bg-hover hover:text-foreground"
              >
                /{command}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
