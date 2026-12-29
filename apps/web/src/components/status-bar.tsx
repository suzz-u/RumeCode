'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Coins,
  GitBranch,
  PanelBottom,
  PanelLeft,
  PanelRight,
} from 'lucide-react';
import { Button, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { useMonthlyUsage } from '@/hooks/use-monthly-usage';
import { api } from '@/lib/api';
import {
  formatCompactNumber,
  formatCost,
  formatDuration,
} from '@/lib/format';
import {
  evaluateMonthlyBudget,
  formatBudgetPercent,
} from '@/lib/monthly-budget';
import { useLiveStore } from '@/store/live';
import { useUiStore } from '@/store/ui';

function StatusToggle({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        className={`size-6 ${active ? 'text-foreground' : 'text-muted'}`}
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

export function StatusBar({ isMobile = false }: { isMobile?: boolean }) {
  const { t, settings, locale } = useAppSettings();
  const activeChatId = useUiStore((state) => state.activeChatId);
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const sidebarVisible = useUiStore((state) => state.sidebarVisible);
  const rightVisible = useUiStore((state) => state.rightVisible);
  const bottomVisible = useUiStore((state) => state.bottomVisible);
  const setSidebarVisible = useUiStore((state) => state.setSidebarVisible);
  const setRightVisible = useUiStore((state) => state.setRightVisible);
  const setBottomVisible = useUiStore((state) => state.setBottomVisible);
  const liveUsage = useLiveStore((state) =>
    activeChatId ? state.usageByChat[activeChatId] : undefined,
  );
  const sseConnected = useLiveStore((state) =>
    activeChatId ? state.sseConnectedByChat[activeChatId] : undefined,
  );

  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: api.getSetupStatus,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: false,
  });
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
    staleTime: 5_000,
  });
  const gitQuery = useQuery({
    queryKey: ['git', activeProjectId],
    queryFn: () => api.gitStatus(activeProjectId!),
    enabled: Boolean(activeProjectId),
    staleTime: 10_000,
    retry: false,
  });
  const monthlyUsageQuery = useMonthlyUsage(
    settings.monthlyCostBudgetUsd !== null,
    60_000,
  );

  const chat = chatQuery.data;
  const models = modelsQuery.data?.models ?? [];
  const projects = projectsQuery.data?.projects ?? [];
  const project = projects.find((item) => item.id === chat?.projectId) ?? null;
  const monthlyBudget =
    monthlyUsageQuery.data && settings.monthlyCostBudgetUsd !== null
      ? evaluateMonthlyBudget(
          monthlyUsageQuery.data.costUsd,
          settings.monthlyCostBudgetUsd,
        )
      : null;
  const effectiveModelId =
    chat?.modelId ?? project?.defaultModelId ?? settings.defaultModelId;
  const effectiveModel =
    models.find((model) => model.id === effectiveModelId) ?? null;

  const lastAssistant = React.useMemo(() => {
    const messages = chat?.messages ?? [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message && message.role === 'assistant') return message;
    }
    return null;
  }, [chat?.messages]);

  const activeRun =
    chat?.status === 'running' ||
    chat?.status === 'queued' ||
    chat?.status === 'awaiting_approval';
  const preferLive = Boolean(liveUsage && activeRun);
  const inputTokens = preferLive
    ? liveUsage!.inputTokens
    : chat?.usage?.inputTokens ?? liveUsage?.inputTokens ?? 0;
  const outputTokens = preferLive
    ? liveUsage!.outputTokens
    : chat?.usage?.outputTokens ?? liveUsage?.outputTokens ?? 0;
  const costUsd = preferLive
    ? liveUsage!.costUsd
    : chat?.usage?.costUsd ?? liveUsage?.costUsd ?? 0;

  const contextLimit = effectiveModel?.contextWindow ?? 0;
  const contextUsed = lastAssistant?.promptTokens ?? null;
  const elapsedMs = preferLive
    ? liveUsage!.durationMs
    : lastAssistant?.durationMs ?? liveUsage?.durationMs ?? null;
  const ttftMs = liveUsage?.ttftMs ?? lastAssistant?.ttftMs ?? null;

  let speed = liveUsage?.tokensPerSec ?? null;
  if (
    speed === null &&
    lastAssistant &&
    lastAssistant.completionTokens !== null &&
    lastAssistant.durationMs !== null &&
    lastAssistant.durationMs > 0
  ) {
    const ttft = lastAssistant.ttftMs ?? 0;
    const generationMs = lastAssistant.durationMs - ttft;
    if (generationMs > 0) speed = lastAssistant.completionTokens / (generationMs / 1000);
  }

  const apiLabel = setupQuery.isError
    ? t('app.disconnected')
    : setupQuery.data
      ? t('app.connected')
      : t('app.loading');
  const apiDot = setupQuery.isError
    ? 'bg-destructive'
    : setupQuery.data
      ? 'bg-success'
      : 'bg-warning';

  const git = gitQuery.data;
  const branchLabel =
    git?.isRepo && git.branch
      ? git.branch
      : git?.isRepo && git.detached
        ? 'detached'
        : t('layout.noBranch');

  const contextLabel =
    contextLimit > 0
      ? `${contextUsed !== null ? formatCompactNumber(contextUsed, locale) : '—'} / ${formatCompactNumber(contextLimit, locale)}`
      : '—';
  const speedLabel =
    speed !== null && Number.isFinite(speed) ? `${speed.toFixed(1)} tok/s` : '—';

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-2 border-t border-border bg-sidebar px-1.5 text-[10px] text-muted">
      <div className="flex min-w-0 shrink-0 items-center gap-1.5">
        {!isMobile ? (
          <div className="flex items-center gap-0.5">
            <StatusToggle
              label={t('layout.sidebar')}
              active={sidebarVisible}
              onClick={() => setSidebarVisible(!sidebarVisible)}
            >
              <PanelLeft />
            </StatusToggle>
            <StatusToggle
              label={t('layout.bottomPanel')}
              active={bottomVisible}
              onClick={() => setBottomVisible(!bottomVisible)}
            >
              <PanelBottom />
            </StatusToggle>
            <StatusToggle
              label={t('layout.rightPanel')}
              active={rightVisible}
              onClick={() => setRightVisible(!rightVisible)}
            >
              <PanelRight />
            </StatusToggle>
          </div>
        ) : null}
        <span className="flex items-center gap-1.5" title={t('layout.apiStatus')}>
          <span className={`size-1.5 shrink-0 rounded-full ${apiDot}`} />
          <span className="max-w-[96px] truncate">{apiLabel}</span>
        </span>
        {activeChatId && sseConnected === false ? (
          <span className="max-w-[140px] truncate text-warning" title={t('chat.connectionLost')}>
            {t('chat.reconnect')}
          </span>
        ) : null}
        <span
          className="hidden min-w-0 items-center gap-1 md:flex"
          title={t('layout.gitBranch')}
        >
          <GitBranch className="size-3 shrink-0" />
          <span className="max-w-[140px] truncate">{branchLabel}</span>
        </span>
      </div>

      <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span className="flex shrink-0 items-center gap-1" title={t('layout.activeModel')}>
          <span className="hidden sm:inline">{t('layout.activeModel')}</span>
          <span className="max-w-[150px] truncate text-foreground">
            {effectiveModel?.displayName ?? t('chat.modelNone')}
          </span>
        </span>
        <span className="shrink-0" title={t('usage.inputTokens')}>
          {t('layout.inputTokens')} {formatCompactNumber(inputTokens, locale)}
        </span>
        <span className="shrink-0" title={t('usage.outputTokens')}>
          {t('layout.outputTokens')} {formatCompactNumber(outputTokens, locale)}
        </span>
        <span className="hidden shrink-0 sm:inline" title={t('layout.contextUsage')}>
          {t('layout.contextUsage')} {contextLabel}
        </span>
        <span className="hidden shrink-0 lg:inline" title={t('layout.speed')}>
          {t('layout.speed')} {speedLabel}
        </span>
        <span className="hidden shrink-0 lg:inline" title={t('layout.ttft')}>
          {t('layout.ttft')} {formatDuration(ttftMs)}
        </span>
        <span className="hidden shrink-0 md:inline" title={t('layout.elapsed')}>
          {t('layout.elapsed')} {formatDuration(elapsedMs)}
        </span>
        <span className="shrink-0" title={t('layout.cost')}>
          {t('layout.cost')} {formatCost(costUsd, locale)}
        </span>
        {monthlyBudget ? (
          <span
            className={`flex shrink-0 items-center gap-1 ${
              monthlyBudget.level === 'limit'
                ? 'text-destructive'
                : monthlyBudget.level === 'warning'
                  ? 'text-warning'
                  : 'text-muted'
            }`}
            title={t('usage.monthlyBudgetNote')}
          >
            {monthlyBudget.level === 'ok' ? (
              <Coins className="size-3 shrink-0" />
            ) : (
              <AlertTriangle className="size-3 shrink-0" />
            )}
            <span>
              {t(
                monthlyBudget.level === 'limit'
                  ? 'usage.monthlyBudgetLimit'
                  : monthlyBudget.level === 'warning'
                    ? 'usage.monthlyBudgetWarning'
                    : 'usage.monthlyBudget',
              )}{' '}
              {t('usage.monthlyBudgetUsage', {
                used: formatCost(monthlyBudget.costUsd, locale),
                limit: formatCost(monthlyBudget.budgetUsd, locale),
                percent: formatBudgetPercent(monthlyBudget.percent),
              })}{' '}
              · {t('usage.monthlyBudgetEstimatedTag')}
            </span>
          </span>
        ) : null}
      </div>
    </footer>
  );
}
