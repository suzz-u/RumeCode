'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bug,
  Eraser,
  FileText,
  ListTree,
  Plus,
  Terminal,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Tooltip,
} from '@rumecode/ui';
import { LIMITS, type ToolCallDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { formatTimeShort, textValue } from '@/lib/format';
import { useLiveStore } from '@/store/live';
import { useUiStore, type BottomTab } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';
import { TerminalView } from './terminal-view';

interface TerminalSlot {
  id: string;
  index: number;
}

const TAB_LABELS: Record<BottomTab, string> = {
  terminal: 'panels.terminal',
  output: 'panels.output',
  problems: 'panels.problems',
  debug: 'panels.debugConsole',
  logs: 'panels.logs',
};

const COMMAND_TOOLS = new Set([
  'execute_command',
  'run_tests',
  'run_build',
  'run_linter',
  'get_diagnostics',
  'get_command_output',
  'stop_command',
]);

function newTerminalId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `terminal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function BottomPanel() {
  const { t, settings, locale } = useAppSettings();
  const { toast } = useToast();
  const bottomTab = useUiStore((state) => state.bottomTab);
  const setBottomTab = useUiStore((state) => state.setBottomTab);
  const setBottomVisible = useUiStore((state) => state.setBottomVisible);
  const projectId = useUiStore((state) => state.activeProjectId);
  const chatId = useUiStore((state) => state.activeChatId);
  const logs = useLiveStore((state) => state.logs);
  const clearLogs = useLiveStore((state) => state.clearLogs);

  const [terminals, setTerminals] = React.useState<TerminalSlot[]>([]);
  const [activeTerminalId, setActiveTerminalId] = React.useState<string | null>(null);
  const [clearNonces, setClearNonces] = React.useState<Record<string, number>>({});
  const [closeTerminalId, setCloseTerminalId] = React.useState<string | null>(null);
  const nextIndexRef = React.useRef(1);
  const terminalClosersRef = React.useRef<Record<string, () => void>>({});

  const registerTerminalClose = React.useCallback(
    (terminalId: string, close: () => void) => {
      terminalClosersRef.current[terminalId] = close;
      return () => {
        if (terminalClosersRef.current[terminalId] === close) {
          delete terminalClosersRef.current[terminalId];
        }
      };
    },
    [],
  );

  React.useEffect(() => {
    for (const close of Object.values(terminalClosersRef.current)) close();
    terminalClosersRef.current = {};
    setTerminals([]);
    setActiveTerminalId(null);
    setClearNonces({});
    nextIndexRef.current = 1;
  }, [projectId]);

  const chatQuery = useQuery({
    queryKey: ['chat', chatId],
    queryFn: () => api.getChat(chatId!),
    enabled: Boolean(chatId),
  });
  const details = chatQuery.data;

  const addTerminal = () => {
    if (!projectId) {
      toast({ title: t('terminal.noProject'), variant: 'warning' });
      return;
    }
    if (terminals.length >= LIMITS.terminalSessions) {
      toast({
        title: t('terminal.sessionLimit', { count: LIMITS.terminalSessions }),
        variant: 'warning',
      });
      return;
    }
    const terminal: TerminalSlot = {
      id: newTerminalId(),
      index: nextIndexRef.current,
    };
    nextIndexRef.current += 1;
    setTerminals((current) => [...current, terminal]);
    setActiveTerminalId(terminal.id);
    setBottomTab('terminal');
  };

  const removeTerminal = (id: string) => {
    const close = terminalClosersRef.current[id];
    if (close) close();
    delete terminalClosersRef.current[id];
    setTerminals((current) => current.filter((terminal) => terminal.id !== id));
    setActiveTerminalId((current) => {
      if (current !== id) return current;
      const remaining = terminals.filter((terminal) => terminal.id !== id);
      return remaining[remaining.length - 1]?.id ?? null;
    });
    setCloseTerminalId(null);
  };

  const activeTerminal = terminals.find((terminal) => terminal.id === activeTerminalId) ?? null;

  const commandCalls = (details?.toolCalls ?? [])
    .filter((call) => COMMAND_TOOLS.has(call.name))
    .sort((left, right) => right.createdAt - left.createdAt);

  const problems = React.useMemo(() => {
    const items: Array<{ id: string; title: string; detail: string }> = [];
    if (details?.errorMessage) {
      items.push({
        id: 'chat-error',
        title: details.errorCode ?? t('common.error'),
        detail: details.errorMessage,
      });
    }
    for (const call of details?.toolCalls ?? []) {
      if (call.status === 'error') {
        items.push({
          id: call.id,
          title: call.name,
          detail: call.error ?? call.result ?? t('common.error'),
        });
      }
    }
    for (const message of details?.messages ?? []) {
      if (message.role === 'assistant' && message.status === 'error' && message.errorMessage) {
        items.push({
          id: message.id,
          title: message.errorCode ?? t('common.error'),
          detail: message.errorMessage,
        });
      }
    }
    return items;
  }, [details]);

  const debugEntries = React.useMemo(() => {
    const entries: Array<{ id: string; kind: string; text: string }> = [];
    for (const message of details?.messages ?? []) {
      if (message.reasoning) {
        entries.push({
          id: `reasoning-${message.id}`,
          kind: 'reasoning',
          text: message.reasoning,
        });
      }
    }
    for (const call of details?.toolCalls ?? []) {
      entries.push({
        id: `tool-${call.id}`,
        kind: `${call.name}:${call.status}`,
        text: textValue(call.arguments),
      });
    }
    return entries.slice(-80);
  }, [details]);

  const tabs: Array<{ id: BottomTab; icon: React.ReactNode }> = [
    { id: 'terminal', icon: <Terminal /> },
    { id: 'output', icon: <ListTree /> },
    { id: 'problems', icon: <AlertTriangle /> },
    { id: 'debug', icon: <Bug /> },
    { id: 'logs', icon: <FileText /> },
  ];

  return (
    <section className="flex h-full min-h-0 flex-col border-t border-border bg-surface">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-sidebar pl-1 pr-1.5">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === bottomTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBottomTab(tab.id)}
                className={`flex h-6 shrink-0 items-center gap-1.5 rounded px-2 text-[11px] transition-colors [&_svg]:size-3.5 ${
                  active ? 'bg-surface text-foreground' : 'text-muted hover:bg-hover hover:text-foreground'
                }`}
                aria-pressed={active}
              >
                {tab.icon}
                {t(TAB_LABELS[tab.id] as Parameters<typeof t>[0])}
              </button>
            );
          })}
        </div>
        <Tooltip content={t('panels.toggleBottom')}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6"
            onClick={() => setBottomVisible(false)}
            aria-label={t('panels.toggleBottom')}
          >
            <X />
          </Button>
        </Tooltip>
      </div>

      <div className="min-h-0 flex-1">
        {bottomTab === 'terminal' ? (
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-border bg-background px-1.5">
              <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
                {terminals.map((terminal) => (
                  <button
                    key={terminal.id}
                    type="button"
                    onClick={() => setActiveTerminalId(terminal.id)}
                    className={`flex h-6 shrink-0 items-center gap-1.5 rounded px-2 text-[10px] ${
                      terminal.id === activeTerminalId
                        ? 'bg-hover text-foreground'
                        : 'text-muted hover:bg-hover hover:text-foreground'
                    }`}
                  >
                    <Terminal className="size-3" />
                    {t('terminal.tabTitle', { index: terminal.index })}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip content={t('terminal.new')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    onClick={addTerminal}
                    disabled={!projectId}
                    aria-label={t('terminal.new')}
                  >
                    <Plus />
                  </Button>
                </Tooltip>
                <Tooltip content={t('terminal.clear')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    disabled={!activeTerminal}
                    onClick={() => {
                      if (!activeTerminal) return;
                      setClearNonces((current) => ({
                        ...current,
                        [activeTerminal.id]: (current[activeTerminal.id] ?? 0) + 1,
                      }));
                    }}
                    aria-label={t('terminal.clear')}
                  >
                    <Eraser />
                  </Button>
                </Tooltip>
                <Tooltip content={t('terminal.close')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6 text-destructive"
                    disabled={!activeTerminal}
                    onClick={() => activeTerminal && setCloseTerminalId(activeTerminal.id)}
                    aria-label={t('terminal.close')}
                  >
                    <X />
                  </Button>
                </Tooltip>
              </div>
            </div>
            <div className="relative min-h-0 flex-1">
              {!projectId ? (
                <div className="flex h-full flex-col items-center justify-center p-4 text-center">
                  <Terminal className="mb-2 size-5 text-muted" />
                  <p className="text-xs text-muted">{t('terminal.noProject')}</p>
                </div>
              ) : terminals.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center p-4 text-center">
                  <Terminal className="mb-2 size-5 text-muted" />
                  <p className="text-xs text-muted">{t('terminal.notConnected')}</p>
                  <Button size="sm" variant="outline" className="mt-2" onClick={addTerminal}>
                    <Plus />
                    {t('terminal.new')}
                  </Button>
                </div>
              ) : (
                terminals.map((terminal) => (
                  <div
                    key={terminal.id}
                    className={terminal.id === activeTerminalId ? 'h-full' : 'hidden'}
                  >
                    {projectId ? (
                      <TerminalView
                        terminalId={terminal.id}
                        projectId={projectId}
                        active={terminal.id === activeTerminalId && bottomTab === 'terminal'}
                        clearSignal={clearNonces[terminal.id] ?? 0}
                        registerClose={(close) => registerTerminalClose(terminal.id, close)}
                      />
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {bottomTab === 'output' ? (
          <div className="h-full overflow-y-auto p-2.5">
            {!chatId || commandCalls.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-muted">
                {t('panels.noOutput')}
              </div>
            ) : (
              <div className="space-y-2">
                {commandCalls.map((call) => (
                  <CommandOutputCard key={call.id} call={call} />
                ))}
              </div>
            )}
          </div>
        ) : null}

        {bottomTab === 'problems' ? (
          <div className="h-full overflow-y-auto p-2.5">
            {problems.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-muted">
                {t('panels.noProblems')}
              </div>
            ) : (
              <div className="space-y-1.5">
                {problems.map((problem) => (
                  <div
                    key={problem.id}
                    className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 p-2"
                  >
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-destructive">{problem.title}</p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-muted">
                        {problem.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {bottomTab === 'debug' ? (
          <div className="h-full overflow-y-auto p-2.5">
            {debugEntries.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-muted">
                {t('panels.noLogs')}
              </div>
            ) : (
              <div className="space-y-2">
                {debugEntries.map((entry) => (
                  <div key={entry.id} className="rounded-md border border-border bg-background p-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-accent">
                      {entry.kind}
                    </p>
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-4 text-muted">
                      {entry.text}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {bottomTab === 'logs' ? (
          <div className="flex h-full flex-col">
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-border px-2.5">
              <span className="text-[10px] uppercase tracking-wide text-muted">
                {t('panels.logs')}
              </span>
              <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={clearLogs}>
                {t('common.clear')}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {logs.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-muted">
                  {t('panels.noLogs')}
                </div>
              ) : (
                <div className="space-y-0.5 font-mono text-[10px]">
                  {logs.map((log) => (
                    <div key={log.id} className="flex gap-2 leading-5">
                      <span className="shrink-0 text-muted">
                        {formatTimeShort(log.time, locale, settings.timezone)}
                      </span>
                      <span
                        className={
                          log.level === 'error'
                            ? 'text-destructive'
                            : log.level === 'tool'
                              ? 'text-accent'
                              : 'text-muted'
                        }
                      >
                        {log.text}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(closeTerminalId)}
        onOpenChange={(open) => {
          if (!open) setCloseTerminalId(null);
        }}
        title={t('terminal.close')}
        description={t('terminal.closeConfirm')}
        confirmLabel={t('terminal.close')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (closeTerminalId) removeTerminal(closeTerminalId);
        }}
      />
    </section>
  );
}

function CommandOutputCard({ call }: { call: ToolCallDto }) {
  const { t } = useAppSettings();
  const command =
    call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
      ? (call.arguments as Record<string, unknown>).command
      : undefined;
  const result = call.result ?? call.error ?? '';
  return (
    <div className="rounded-md border border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium text-foreground">{call.name}</p>
          {typeof command === 'string' ? (
            <p className="truncate font-mono text-[10px] text-muted">$ {command}</p>
          ) : null}
        </div>
        <Badge
          variant={
            call.status === 'completed'
              ? 'success'
              : call.status === 'error'
                ? 'destructive'
                : 'warning'
          }
        >
          {call.status === 'completed'
            ? t('tools.status.completed')
            : call.status === 'error'
              ? t('tools.status.error')
              : call.status === 'running'
                ? t('tools.status.running')
                : t('tools.status.pending')}
        </Badge>
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[10px] leading-4 text-muted">
        {result || t('panels.noOutput')}
      </pre>
    </div>
  );
}
