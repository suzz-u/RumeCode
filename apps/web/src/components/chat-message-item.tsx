'use client';

import * as React from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  Badge,
  Button,
  Tooltip,
} from '@rumecode/ui';
import type { MessageDto, ToolCallDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { formatCost, formatDuration, formatNumber } from '@/lib/format';
import { MarkdownContent } from './markdown-content';
import { ToolCallCard } from './tool-call-card';
import { useToast } from './toast';

export function ChatMessageItem({
  message,
  toolCalls,
  chatId,
  projectId,
  isLastAssistant,
  onRegenerate,
  regenerating,
}: {
  message: MessageDto;
  toolCalls: ToolCallDto[];
  chatId: string;
  projectId?: string | null;
  isLastAssistant: boolean;
  onRegenerate: () => void;
  regenerating: boolean;
}) {
  const { t, locale } = useAppSettings();
  const { toast } = useToast();
  const [copied, setCopied] = React.useState(false);
  const [showReasoning, setShowReasoning] = React.useState(true);

  if (message.role === 'user') {
    const images = message.attachments.filter(
      (attachment) => attachment.kind === 'image' && attachment.dataBase64,
    );
    const files = message.attachments.filter((attachment) => attachment.kind !== 'image');
    return (
      <div
        className="flex justify-end py-2"
        style={{ contentVisibility: 'auto', containIntrinsicSize: '1px 120px' }}
      >
        <div className="max-w-[88%] rounded-md border border-border bg-hover/60 px-3 py-2">
          {message.content ? (
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
              {message.content}
            </p>
          ) : null}
          {images.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {images.map((attachment, index) => (
                <img
                  key={`${attachment.name}:${index}`}
                  src={`data:${attachment.mime};base64,${attachment.dataBase64}`}
                  alt={attachment.name}
                  className="max-h-44 max-w-full rounded border border-border object-contain"
                />
              ))}
            </div>
          ) : null}
          {files.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {files.map((attachment, index) => (
                <Badge key={`${attachment.name}:${index}`} variant="outline">
                  {attachment.name}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const isStreaming = message.status === 'streaming';
  const hasError = message.status === 'error' && Boolean(message.errorMessage);
  const canShowUsage =
    message.promptTokens !== null ||
    message.completionTokens !== null ||
    message.costUsd !== null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: t('errors.generic'), variant: 'error' });
    }
  };

  return (
    <div
      className="group py-2"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '1px 200px' }}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-accent">
          {isStreaming ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-xs font-medium text-foreground">RumeCode</span>
              {message.providerName ? (
                <span className="truncate text-[10px] text-muted">{message.providerName}</span>
              ) : null}
              {isStreaming ? (
                <span className="flex items-center gap-1.5 text-[10px] text-accent">
                  <span className="streaming-dot size-1.5 rounded-full bg-accent" />
                  {t('chat.thinking')}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
              {isLastAssistant && !isStreaming && !hasError ? (
                <Tooltip content={t('chat.regenerate')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    onClick={onRegenerate}
                    disabled={regenerating}
                    aria-label={t('chat.regenerate')}
                  >
                    {regenerating ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  </Button>
                </Tooltip>
              ) : null}
              {message.content ? (
                <Tooltip content={copied ? t('common.copied') : t('chat.copyMessage')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    onClick={() => void copy()}
                    aria-label={t('chat.copyMessage')}
                  >
                    {copied ? <Check /> : <Copy />}
                  </Button>
                </Tooltip>
              ) : null}
            </div>
          </div>

          {message.reasoning ? (
            <div className="mt-1.5 rounded-md border border-border bg-background/60">
              <button
                type="button"
                onClick={() => setShowReasoning((current) => !current)}
                className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[10px] font-medium text-muted hover:text-foreground"
              >
                {showReasoning ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                {t('chat.reasoning')}
                <span className="ml-auto hidden font-normal text-muted/70 sm:inline">
                  {t('chat.reasoningNote')}
                </span>
              </button>
              {showReasoning ? (
                <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words border-t border-border px-2.5 py-2 text-[11px] leading-5 text-muted">
                  {message.reasoning}
                </p>
              ) : null}
            </div>
          ) : null}

          {hasError ? (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-destructive">
                  {message.errorCode ?? t('chat.error')}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-muted">
                  {message.errorMessage}
                </p>
              </div>
            </div>
          ) : null}

          {message.content ? (
            <div className="mt-2">
              <MarkdownContent content={message.content} projectId={projectId} />
              {isStreaming ? (
                <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-text-bottom" />
              ) : null}
            </div>
          ) : isStreaming && toolCalls.length === 0 ? (
            <div className="mt-2 flex items-center gap-2 text-xs text-muted">
              <span className="streaming-dot size-1.5 rounded-full bg-accent" />
              {t('chat.thinking')}
            </div>
          ) : null}

          {toolCalls.length > 0 ? (
            <div className="mt-2 space-y-1.5">
              {toolCalls.map((toolCall) => (
                <ToolCallCard key={toolCall.id} toolCall={toolCall} chatId={chatId} />
              ))}
            </div>
          ) : null}

          {canShowUsage && !isStreaming ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted">
              {message.promptTokens !== null ? (
                <span>
                  {t('layout.inputTokens')} {formatNumber(message.promptTokens, locale)}
                </span>
              ) : null}
              {message.completionTokens !== null ? (
                <span>
                  {t('layout.outputTokens')} {formatNumber(message.completionTokens, locale)}
                </span>
              ) : null}
              {message.costUsd !== null ? <span>{formatCost(message.costUsd, locale)}</span> : null}
              {message.ttftMs !== null ? (
                <span>
                  {t('layout.ttft')} {formatDuration(message.ttftMs)}
                </span>
              ) : null}
              {message.durationMs !== null ? (
                <span>{t('chat.duration', { duration: formatDuration(message.durationMs) })}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
