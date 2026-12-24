'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Clock,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import type { ToolCallDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { formatDuration, textValue } from '@/lib/format';
import { useToast } from './toast';

const STATUS_KEYS: Record<ToolCallDto['status'], MessageKey> = {
  pending: 'tools.status.pending',
  pending_approval: 'tools.status.pending_approval',
  approved: 'tools.status.approved',
  denied: 'tools.status.denied',
  running: 'tools.status.running',
  completed: 'tools.status.completed',
  error: 'tools.status.error',
};

function statusVariant(
  status: ToolCallDto['status'],
): 'neutral' | 'default' | 'success' | 'warning' | 'destructive' {
  if (status === 'completed') return 'success';
  if (status === 'error') return 'destructive';
  if (status === 'running') return 'default';
  if (status === 'pending_approval' || status === 'approved' || status === 'pending') return 'warning';
  return 'neutral';
}

function commandFromArgs(args: unknown): string | null {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const command = (args as Record<string, unknown>).command;
    if (typeof command === 'string') return command;
  }
  return null;
}

function pathFromArgs(args: unknown): string | null {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    const value = record.path ?? record.source ?? record.from;
    return typeof value === 'string' ? value : null;
  }
  return null;
}

const COMMAND_TOOLS = new Set([
  'execute_command',
  'run_tests',
  'run_build',
  'run_linter',
  'get_diagnostics',
]);

export function ToolCallCard({
  toolCall,
  chatId,
}: {
  toolCall: ToolCallDto;
  chatId: string;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [approving, setApproving] = React.useState<'approve' | 'deny' | null>(null);
  const [showArgs, setShowArgs] = React.useState(false);
  const [showResult, setShowResult] = React.useState(
    COMMAND_TOOLS.has(toolCall.name) || toolCall.status === 'error',
  );

  const labelKey = `tools.${toolCall.name}` as MessageKey;
  const label = t(labelKey);
  const isCommand = COMMAND_TOOLS.has(toolCall.name);
  const command = commandFromArgs(toolCall.arguments);
  const path = pathFromArgs(toolCall.arguments);
  const busy = toolCall.status === 'running' || toolCall.status === 'pending' || toolCall.status === 'approved';
  const result = toolCall.result ?? toolCall.error ?? '';

  const decide = async (decision: 'approve' | 'deny') => {
    setApproving(decision);
    try {
      await api.approveToolCall(chatId, toolCall.toolCallId, decision);
      void queryClient.invalidateQueries({ queryKey: ['chat', chatId] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description:
          error instanceof ApiClientError ? error.message : error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setApproving(null);
    }
  };

  return (
    <div className="my-2 rounded-md border border-border bg-sidebar/60">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <span className="flex size-5 shrink-0 items-center justify-center rounded border border-border bg-background text-muted">
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : toolCall.status === 'error' || toolCall.status === 'denied' ? (
            <AlertTriangle className="size-3" />
          ) : toolCall.status === 'pending_approval' ? (
            <ShieldCheck className="size-3 text-warning" />
          ) : (
            <Check className="size-3 text-success" />
          )}
        </span>
        <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-foreground">{label}</p>
        <Badge variant={statusVariant(toolCall.status)}>{t(STATUS_KEYS[toolCall.status])}</Badge>
        {toolCall.durationMs !== null ? (
          <span className="hidden shrink-0 items-center gap-1 text-[10px] text-muted sm:flex">
            <Clock className="size-2.5" />
            {formatDuration(toolCall.durationMs)}
          </span>
        ) : null}
      </div>

      {isCommand && command ? (
        <div className="border-t border-border bg-background px-2.5 py-1.5">
          <code className="block whitespace-pre-wrap break-words font-mono text-[11px] text-foreground">
            $ {command}
          </code>
        </div>
      ) : path ? (
        <div className="border-t border-border bg-background px-2.5 py-1.5">
          <code className="block truncate font-mono text-[11px] text-foreground">{path}</code>
        </div>
      ) : null}

      {toolCall.status === 'pending_approval' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-warning/5 px-2.5 py-2">
          <p className="text-[11px] text-warning">{t('errors.approvalRequired')}</p>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[10px]"
              disabled={approving !== null}
              onClick={() => void decide('deny')}
            >
              {approving === 'deny' ? <Loader2 className="animate-spin" /> : <X />}
              {t('chat.deny')}
            </Button>
            <Button
              size="sm"
              className="h-6 px-2 text-[10px]"
              disabled={approving !== null}
              onClick={() => void decide('approve')}
            >
              {approving === 'approve' ? <Loader2 className="animate-spin" /> : <Check />}
              {t('chat.approve')}
            </Button>
          </div>
        </div>
      ) : null}

      {toolCall.error && toolCall.status !== 'pending_approval' ? (
        <div className="border-t border-border bg-destructive/5 px-2.5 py-1.5 text-[11px] text-destructive">
          {toolCall.error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1 border-t border-border px-2 py-1">
        <button
          type="button"
          onClick={() => setShowArgs((current) => !current)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted hover:bg-hover hover:text-foreground"
        >
          {showArgs ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          {t('tools.arguments')}
        </button>
        {result ? (
          <button
            type="button"
            onClick={() => setShowResult((current) => !current)}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted hover:bg-hover hover:text-foreground"
          >
            {showResult ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            {t('tools.result')}
          </button>
        ) : null}
        {toolCall.exitCode !== null ? (
          <Badge variant={toolCall.exitCode === 0 ? 'success' : 'destructive'}>
            {t('chat.exitCode', { code: toolCall.exitCode })}
          </Badge>
        ) : null}
      </div>

      {showArgs ? (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-border bg-background px-2.5 py-2 font-mono text-[10px] leading-4 text-muted">
          {textValue(toolCall.arguments)}
        </pre>
      ) : null}
      {showResult && result ? (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-border bg-background px-2.5 py-2 font-mono text-[10px] leading-4 text-foreground">
          {result}
        </pre>
      ) : null}
    </div>
  );
}
