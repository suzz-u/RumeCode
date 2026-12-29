'use client';

import * as React from 'react';
import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  Skeleton,
} from '@rumecode/ui';
import { intlLocale } from '@rumecode/shared';
import type {
  UsageBreakdown,
  UsageRange,
  UsageRecordDto,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { useMonthlyUsage } from '@/hooks/use-monthly-usage';
import { api, triggerBlobDownload } from '@/lib/api';
import {
  formatCompactNumber,
  formatCost,
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
} from '@/lib/format';
import {
  evaluateMonthlyBudget,
  formatBudgetPercent,
} from '@/lib/monthly-budget';
import { useToast } from './toast';

const RANGES: Array<{ value: UsageRange; labelKey: MessageKey }> = [
  { value: 'today', labelKey: 'usage.today' },
  { value: '7d', labelKey: 'usage.week' },
  { value: '30d', labelKey: 'usage.month' },
  { value: 'all', labelKey: 'usage.allTime' },
];

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function formatQuotaAmount(
  value: number,
  currency: string | undefined,
  locale: string,
): string {
  if (currency && /^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(intlLocale(locale), {
        style: 'currency',
        currency: currency.toUpperCase(),
        maximumFractionDigits: 2,
      }).format(value);
    } catch {
      // Fall through to the plain number format.
    }
  }
  return new Intl.NumberFormat(intlLocale(locale), {
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

function breakdownName(row: UsageBreakdown, t: (key: MessageKey) => string): string {
  if (row.id === 'none') return t('usage.noProject');
  if (row.id === 'unknown') return t('usage.unknown');
  return row.name;
}

function BreakdownTable({
  title,
  nameLabelKey,
  rows,
}: {
  title: string;
  nameLabelKey: MessageKey;
  rows: UsageBreakdown[];
}) {
  const { t, locale } = useAppSettings();
  return (
    <div className="rounded-md border border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h3 className="text-xs font-semibold text-foreground">{title}</h3>
        <span className="text-[10px] text-muted">
          {t('usage.requests')} · {formatNumber(
            rows.reduce((sum, row) => sum + row.requests, 0),
            locale,
          )}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-muted">{t('usage.noData')}</p>
      ) : (
        <div className="max-h-52 overflow-auto">
          <table className="w-full min-w-[480px] text-left text-[11px]">
            <thead className="sticky top-0 bg-background text-muted">
              <tr className="border-b border-border">
                <th className="px-3 py-1.5 font-medium">{t(nameLabelKey)}</th>
                <th className="px-2 py-1.5 text-right font-medium">
                  {t('usage.requests')}
                </th>
                <th className="px-2 py-1.5 text-right font-medium">
                  {t('usage.tableTokens')}
                </th>
                <th className="px-3 py-1.5 text-right font-medium">
                  {t('usage.tableCost')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-b-0">
                  <td className="max-w-[220px] truncate px-3 py-1.5 text-foreground">
                    {breakdownName(row, t)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right text-muted">
                    {formatNumber(row.requests, locale)}
                    {row.errors > 0 ? (
                      <span className="ml-1 text-destructive">
                        ({formatNumber(row.errors, locale)})
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right text-muted">
                    {formatCompactNumber(row.inputTokens, locale)} /{' '}
                    {formatCompactNumber(row.outputTokens, locale)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right text-foreground">
                    {formatCost(row.costUsd, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RecentRequests({ records }: { records: UsageRecordDto[] }) {
  const { t, locale, settings } = useAppSettings();
  return (
    <div className="rounded-md border border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h3 className="text-xs font-semibold text-foreground">
          {t('sidebar.recent')}
        </h3>
        <span className="text-[10px] text-muted">{records.length}</span>
      </div>
      {records.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-muted">{t('usage.noData')}</p>
      ) : (
        <div className="max-h-64 overflow-auto">
          <table className="w-full min-w-[640px] text-left text-[11px]">
            <thead className="sticky top-0 bg-background text-muted">
              <tr className="border-b border-border">
                <th className="px-3 py-1.5 font-medium">{t('usage.tableDate')}</th>
                <th className="px-2 py-1.5 font-medium">{t('usage.model')}</th>
                <th className="px-2 py-1.5 text-right font-medium">
                  {t('usage.tableTokens')}
                </th>
                <th className="px-2 py-1.5 text-right font-medium">
                  {t('usage.tableDuration')}
                </th>
                <th className="px-2 py-1.5 text-right font-medium">
                  {t('usage.tableCost')}
                </th>
                <th className="px-3 py-1.5 text-right font-medium">
                  {t('usage.tableStatus')}
                </th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => {
                const statusLabel =
                  record.status === 'success'
                    ? t('status.success')
                    : record.status === 'error'
                      ? t('status.error')
                      : record.status;
                return (
                  <tr
                    key={record.id}
                    className="border-b border-border last:border-b-0"
                    title={record.errorCode ?? undefined}
                  >
                    <td className="whitespace-nowrap px-3 py-1.5 text-muted">
                      {formatDateTime(
                        record.createdAt,
                        locale,
                        settings.timezone,
                        settings.dateFormat,
                      )}
                    </td>
                    <td className="max-w-[200px] px-2 py-1.5">
                      <p className="truncate text-foreground">
                        {record.modelName || t('usage.unknown')}
                      </p>
                      <p className="truncate text-[10px] text-muted">
                        {record.providerName || t('usage.unknown')}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right text-muted">
                      {formatCompactNumber(record.inputTokens, locale)} /{' '}
                      {formatCompactNumber(record.outputTokens, locale)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right text-muted">
                      {formatDuration(record.durationMs)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right text-foreground">
                      {formatCost(record.costUsd, locale)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        {record.estimated ? (
                          <Badge variant="outline">{t('usage.estimated')}</Badge>
                        ) : null}
                        <Badge
                          variant={
                            record.status === 'success'
                              ? 'success'
                              : record.status === 'error'
                                ? 'destructive'
                                : 'neutral'
                          }
                        >
                          {statusLabel}
                        </Badge>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function UsageDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, settings, locale } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [range, setRange] = React.useState<UsageRange>('7d');
  const [offset, setOffset] = React.useState(0);
  const [projectId, setProjectId] = React.useState('');
  const [providerId, setProviderId] = React.useState('');
  const [modelId, setModelId] = React.useState('');
  const [exporting, setExporting] = React.useState<'csv' | 'json' | null>(null);

  const filters = React.useMemo(
    () => ({
      projectId: projectId || undefined,
      providerId: providerId || undefined,
      modelId: modelId || undefined,
    }),
    [projectId, providerId, modelId],
  );

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
    enabled: open,
    staleTime: 30_000,
  });
  const providersQuery = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
    enabled: open,
    staleTime: 30_000,
  });
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    enabled: open,
    staleTime: 30_000,
  });
  const usageQuery = useQuery({
    queryKey: ['usage', range, filters, offset],
    queryFn: () => api.usageDashboard(range, filters, offset),
    enabled: open,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    retry: 1,
  });
  const monthlyUsageQuery = useMonthlyUsage(
    open && settings.monthlyCostBudgetUsd !== null,
  );

  const projects = projectsQuery.data?.projects ?? [];
  const providers = providersQuery.data?.providers ?? [];
  const models = modelsQuery.data?.models ?? [];
  const filteredModels = models.filter(
    (model) => !providerId || model.providerId === providerId,
  );
  const dashboard = usageQuery.data;
  const monthlyBudget =
    monthlyUsageQuery.data && settings.monthlyCostBudgetUsd !== null
      ? evaluateMonthlyBudget(
          monthlyUsageQuery.data.costUsd,
          settings.monthlyCostBudgetUsd,
        )
      : null;

  const limitsResults = useQueries({
    queries: providers.map((provider) => ({
      queryKey: ['provider-limits', provider.id],
      queryFn: () => api.providerLimits(provider.id),
      enabled: open,
      staleTime: 60_000,
      retry: false,
    })),
  });

  const refreshLimits = () => {
    void queryClient.invalidateQueries({ queryKey: ['provider-limits'] });
  };

  const exportUsage = async (format: 'csv' | 'json') => {
    setExporting(format);
    try {
      const blob = await api.exportUsage(range, format, filters, offset);
      const periodSuffix = range === 'all' || offset === 0 ? range : `${range}-${offset}`;
      triggerBlobDownload(blob, `rumecode-usage-${periodSuffix}.${format}`);
      toast({ title: t('usage.exported'), variant: 'success' });
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const totals = dashboard?.totals ?? null;
  const hasUsage = Boolean(
    totals &&
      (totals.requests > 0 ||
        totals.inputTokens > 0 ||
        totals.outputTokens > 0 ||
        totals.costUsd > 0),
  );
  const daily = (dashboard?.daily ?? []).slice(-90);
  const chartMax = Math.max(
    1,
    ...daily.map((bucket) => bucket.inputTokens + bucket.outputTokens),
  );
  const hasChartData = daily.some(
    (bucket) => bucket.inputTokens + bucket.outputTokens > 0,
  );

  const statTiles: Array<{
    key: string;
    label: string;
    value: string;
    title?: string;
  }> = totals
    ? [
        {
          key: 'input',
          label: t('usage.inputTokens'),
          value: formatCompactNumber(totals.inputTokens, locale),
        },
        {
          key: 'output',
          label: t('usage.outputTokens'),
          value: formatCompactNumber(totals.outputTokens, locale),
        },
        {
          key: 'total',
          label: t('usage.totalTokens'),
          value: formatCompactNumber(totals.inputTokens + totals.outputTokens, locale),
        },
        {
          key: 'cached',
          label: t('usage.cachedTokens'),
          value: formatCompactNumber(totals.cachedTokens, locale),
        },
        {
          key: 'cost',
          label: t('usage.cost'),
          value: formatCost(totals.costUsd, locale),
        },
        {
          key: 'requests',
          label: t('usage.requests'),
          value: formatNumber(totals.requests, locale),
          title: t('usage.requestsHelp'),
        },
        {
          key: 'success',
          label: t('usage.successRate'),
          value: totals.requests > 0 ? `${totals.successRate.toFixed(1)}%` : '—',
        },
        {
          key: 'duration',
          label: t('usage.avgLatency'),
          value: formatDuration(totals.avgDurationMs),
        },
        {
          key: 'ttft',
          label: t('usage.ttft'),
          value: formatDuration(totals.avgTtftMs),
        },
        {
          key: 'speed',
          label: t('usage.avgSpeed'),
          value:
            totals.avgTokensPerSec !== null
              ? `${totals.avgTokensPerSec.toFixed(1)} tok/s`
              : '—',
          title: t('usage.speedNote'),
        },
      ]
    : [];

  const formatResetsAt = (value: string): string => {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return value;
    return formatDateTime(parsed, locale, settings.timezone, settings.dateFormat);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[90dvh] max-h-[90dvh] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="size-4 text-accent" />
            {t('usage.title')}
          </DialogTitle>
          <DialogDescription>{t('usage.subtitle')}</DialogDescription>
        </DialogHeader>

        <div className="shrink-0 space-y-2 border-b border-border bg-surface px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="flex flex-wrap items-center gap-1"
                role="tablist"
                aria-label={t('usage.title')}
              >
                {RANGES.map((item) => {
                  const active = range === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setRange(item.value);
                        setOffset(0);
                      }}
                      className={`h-7 rounded-md border px-2.5 text-xs transition-colors ${
                        active
                          ? 'border-accent/40 bg-accent/10 text-accent'
                          : 'border-border text-muted hover:bg-hover hover:text-foreground'
                      }`}
                    >
                      {t(item.labelKey)}
                    </button>
                  );
                })}
              </div>
              {range !== 'all' ? (
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="size-7"
                    onClick={() => setOffset((current) => current + 1)}
                    aria-label={t('usage.previousPeriod')}
                    title={t('usage.previousPeriod')}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="size-7"
                    onClick={() => setOffset((current) => Math.max(0, current - 1))}
                    disabled={offset === 0}
                    aria-label={t('usage.nextPeriod')}
                    title={t('usage.nextPeriod')}
                  >
                    <ChevronRight />
                  </Button>
                  <span
                    className="inline-flex items-center gap-1 px-1 text-[11px] text-muted"
                    title={t('usage.periodLabel')}
                  >
                    <CalendarDays className="size-3.5 shrink-0" />
                    {dashboard &&
                    dashboard.range === range &&
                    dashboard.offset === offset &&
                    dashboard.periodStart !== null &&
                    dashboard.periodEnd !== null ? (
                      <span>
                        {t('usage.periodRange', {
                          start: formatDate(
                            dashboard.periodStart,
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          ),
                          end: formatDate(
                            dashboard.periodEnd,
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          ),
                        })}
                      </span>
                    ) : (
                      <span>{t('common.loading')}</span>
                    )}
                  </span>
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => exportUsage('csv')}
                disabled={exporting !== null}
              >
                {exporting === 'csv' ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Download />
                )}
                {t('usage.exportCsv')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => exportUsage('json')}
                disabled={exporting !== null}
              >
                {exporting === 'json' ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Download />
                )}
                {t('usage.exportJson')}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => void usageQuery.refetch()}
                aria-label={t('common.refresh')}
              >
                <RefreshCw className={usageQuery.isFetching ? 'animate-spin' : ''} />
              </Button>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="grid gap-1">
              <Label htmlFor="usage-filter-project" className="text-[11px]">
                {t('usage.project')}
              </Label>
              <Select
                id="usage-filter-project"
                className="h-7"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
              >
                <option value="">{t('common.all')}</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="usage-filter-provider" className="text-[11px]">
                {t('usage.provider')}
              </Label>
              <Select
                id="usage-filter-provider"
                className="h-7"
                value={providerId}
                onChange={(event) => {
                  const next = event.target.value;
                  setProviderId(next);
                  if (modelId) {
                    const selected = models.find((model) => model.id === modelId);
                    if (selected && next && selected.providerId !== next) setModelId('');
                  }
                }}
              >
                <option value="">{t('common.all')}</option>
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="usage-filter-model" className="text-[11px]">
                {t('usage.model')}
              </Label>
              <Select
                id="usage-filter-model"
                className="h-7"
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
              >
                <option value="">{t('common.all')}</option>
                {filteredModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.displayName}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {monthlyBudget ? (
            <div
              className={`rounded-md border p-3 ${
                monthlyBudget.level === 'limit'
                  ? 'border-destructive/30 bg-destructive/5'
                  : monthlyBudget.level === 'warning'
                    ? 'border-warning/30 bg-warning/5'
                    : 'border-border bg-background'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {monthlyBudget.level === 'ok' ? (
                      <Coins className="size-3.5 text-muted" />
                    ) : (
                      <AlertTriangle
                        className={`size-3.5 ${
                          monthlyBudget.level === 'limit'
                            ? 'text-destructive'
                            : 'text-warning'
                        }`}
                      />
                    )}
                    {t('usage.monthlyBudget')}
                  </h3>
                  <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                    {t('usage.monthlyBudgetNote')}
                  </p>
                </div>
                <Badge
                  variant={
                    monthlyBudget.level === 'limit'
                      ? 'destructive'
                      : monthlyBudget.level === 'warning'
                        ? 'warning'
                        : 'success'
                  }
                >
                  {t(
                    monthlyBudget.level === 'limit'
                      ? 'usage.monthlyBudgetLimit'
                      : monthlyBudget.level === 'warning'
                        ? 'usage.monthlyBudgetWarning'
                        : 'usage.monthlyBudgetWithin',
                  )}
                </Badge>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-foreground">
                  {t('usage.monthlyBudgetUsage', {
                    used: formatCost(monthlyBudget.costUsd, locale),
                    limit: formatCost(monthlyBudget.budgetUsd, locale),
                    percent: formatBudgetPercent(monthlyBudget.percent),
                  })}
                </span>
                <span className="text-muted">
                  {t('usage.monthlyBudgetEstimatedTag')}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
                <div
                  className={`h-full rounded-full ${
                    monthlyBudget.level === 'limit'
                      ? 'bg-destructive'
                      : monthlyBudget.level === 'warning'
                        ? 'bg-warning'
                        : 'bg-accent'
                  }`}
                  style={{ width: `${clampPercent(monthlyBudget.percent)}%` }}
                />
              </div>
            </div>
          ) : null}

          {usageQuery.isLoading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((item) => (
                  <Skeleton key={item} className="h-16 w-full" />
                ))}
              </div>
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-52 w-full" />
            </div>
          ) : null}

          {usageQuery.isError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="min-w-0">
                  <p className="font-medium text-destructive">{t('errors.generic')}</p>
                  <p className="mt-0.5 break-words text-muted">
                    {usageQuery.error instanceof Error
                      ? usageQuery.error.message
                      : t('errors.network')}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => void usageQuery.refetch()}
              >
                <RefreshCw />
                {t('common.retry')}
              </Button>
            </div>
          ) : null}

          {!usageQuery.isLoading && !usageQuery.isError && !hasUsage ? (
            <div className="rounded-md border border-border bg-background px-4 py-8 text-center">
              <p className="text-sm font-medium text-foreground">
                {range !== 'all' && offset > 0
                  ? t('usage.noDataPeriod')
                  : t('usage.noData')}
              </p>
              <p className="mx-auto mt-1 max-w-lg text-xs leading-5 text-muted">
                {t('usage.estimatedNote')}
              </p>
            </div>
          ) : null}

          {!usageQuery.isLoading && !usageQuery.isError && totals && hasUsage ? (
            <>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
                {statTiles.map((tile) => (
                  <div
                    key={tile.key}
                    className="rounded-md border border-border bg-background p-2.5"
                    title={tile.title}
                  >
                    <p className="truncate text-[10px] text-muted">{tile.label}</p>
                    <p className="mt-1 truncate text-base font-semibold tracking-tight text-foreground">
                      {tile.value}
                    </p>
                  </div>
                ))}
              </div>

              {totals.estimatedRequests > 0 ? (
                <div className="rounded-md border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] leading-4 text-warning">
                  <p>
                    {t('usage.measured')}:{' '}
                    {formatNumber(totals.measuredRequests, locale)} ·{' '}
                    {t('usage.estimated')}:{' '}
                    {formatNumber(totals.estimatedRequests, locale)}
                  </p>
                  <p className="mt-0.5 text-muted">{t('usage.estimatedNote')}</p>
                </div>
              ) : null}

              <div className="rounded-md border border-border bg-background p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    {t('usage.byDay')}
                  </h3>
                  <div className="flex items-center gap-2 text-[10px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block size-2 rounded-sm bg-accent/40" />
                      {t('usage.inputTokens')}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block size-2 rounded-sm bg-accent" />
                      {t('usage.outputTokens')}
                    </span>
                  </div>
                </div>
                {!hasChartData ? (
                  <p className="py-6 text-center text-xs text-muted">
                    {t('usage.noData')}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <div
                      className="flex h-32 min-w-full items-end gap-1"
                      role="img"
                      aria-label={t('usage.byDay')}
                    >
                      {daily.map((bucket) => {
                        const total = bucket.inputTokens + bucket.outputTokens;
                        const inputPct = (bucket.inputTokens / chartMax) * 100;
                        const outputPct = (bucket.outputTokens / chartMax) * 100;
                        const label = `${bucket.date} · ${t('usage.inputTokens')} ${formatCompactNumber(bucket.inputTokens, locale)} · ${t('usage.outputTokens')} ${formatCompactNumber(bucket.outputTokens, locale)} · ${t('usage.cost')} ${formatCost(bucket.costUsd, locale)}`;
                        return (
                          <div
                            key={bucket.date}
                            className="flex h-full min-w-[6px] flex-1 flex-col items-stretch justify-end"
                            title={label}
                            aria-label={label}
                          >
                            <div
                              className="w-full bg-accent"
                              style={{
                                height: `${total > 0 ? outputPct : 0}%`,
                                minHeight: bucket.outputTokens > 0 ? 2 : 0,
                              }}
                            />
                            <div
                              className="w-full bg-accent/40"
                              style={{
                                height: `${total > 0 ? inputPct : 0}%`,
                                minHeight: bucket.inputTokens > 0 ? 2 : 0,
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-muted">
                      <span>{daily[0]?.date}</span>
                      {daily.length > 1 ? (
                        <span>{daily[daily.length - 1]?.date}</span>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>

              <BreakdownTable
                title={t('usage.byModel')}
                nameLabelKey="usage.model"
                rows={dashboard?.byModel ?? []}
              />
              <BreakdownTable
                title={t('usage.byProvider')}
                nameLabelKey="usage.provider"
                rows={dashboard?.byProvider ?? []}
              />
              <BreakdownTable
                title={t('usage.byProject')}
                nameLabelKey="usage.project"
                rows={dashboard?.byProject ?? []}
              />

              <RecentRequests records={dashboard?.recent ?? []} />

              <p className="text-[10px] leading-4 text-muted">{t('usage.speedNote')}</p>
            </>
          ) : null}

          <div className="rounded-md border border-border bg-background p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-foreground">
                  {t('usage.limits')}
                </h3>
                <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                  {t('usage.limitsSubtitle')}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={refreshLimits}
              >
                <RefreshCw />
                {t('usage.refreshLimits')}
              </Button>
            </div>

            <div className="mt-3 space-y-2">
              {providersQuery.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : null}
              {!providersQuery.isLoading && providers.length === 0 ? (
                <p className="text-[11px] text-muted">{t('providers.noProviders')}</p>
              ) : null}

              {providers.map((provider, index) => {
                const query = limitsResults[index];
                const noteKey: MessageKey | null =
                  provider.preset === 'openrouter'
                    ? 'usage.openRouterNote'
                    : provider.preset === 'deepseek'
                      ? 'usage.deepseekNote'
                      : provider.preset === 'openkodo'
                        ? 'usage.openKodoNote'
                        : null;
                const quota =
                  query?.data?.available && query.data.quota
                    ? query.data.quota
                    : null;
                return (
                  <div
                    key={provider.id}
                    className="rounded-md border border-border bg-surface p-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-xs font-medium text-foreground">
                        {provider.name}
                      </p>
                      {quota ? (
                        <Badge variant="success">{t('usage.measured')}</Badge>
                      ) : null}
                    </div>
                    {noteKey ? (
                      <p className="mt-1 text-[11px] leading-4 text-muted">
                        {t(noteKey)}
                      </p>
                    ) : null}

                    {query?.isLoading ? (
                      <Skeleton className="mt-2 h-12 w-full" />
                    ) : null}

                    {query?.isError ? (
                      <div className="mt-2 flex items-start gap-2 text-[11px]">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                        <div className="min-w-0">
                          <p className="text-destructive">{t('usage.quotaError')}</p>
                          <p className="mt-0.5 break-words text-muted">
                            {query?.error instanceof Error ? query.error.message : ''}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    {!query?.isLoading && !query?.isError && query?.data ? (
                      quota ? (
                        <div className="mt-2 space-y-2">
                          {quota.plan ? (
                            <Badge variant="outline">{quota.plan}</Badge>
                          ) : null}
                          {quota.creditsRemaining !== undefined ? (
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-muted">
                                {t('usage.creditsRemaining')}
                              </span>
                              <span className="font-medium text-foreground">
                                {formatQuotaAmount(
                                  quota.creditsRemaining,
                                  quota.currency,
                                  locale,
                                )}
                              </span>
                            </div>
                          ) : null}
                          {quota.creditsIncluded !== undefined ? (
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-muted">
                                {t('usage.creditsIncluded')}
                              </span>
                              <span className="font-medium text-foreground">
                                {formatQuotaAmount(
                                  quota.creditsIncluded,
                                  quota.currency,
                                  locale,
                                )}
                              </span>
                            </div>
                          ) : null}
                          {quota.windows?.map((window, windowIndex) => {
                            const usedPercent = window.usedPercent;
                            const clamped =
                              usedPercent !== undefined
                                ? clampPercent(usedPercent)
                                : null;
                            const barTone =
                              clamped === null
                                ? 'bg-accent'
                                : clamped >= 90
                                  ? 'bg-destructive'
                                  : clamped >= 70
                                    ? 'bg-warning'
                                    : 'bg-accent';
                            return (
                              <div
                                key={`${window.label}-${windowIndex}`}
                                className="space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="truncate text-muted">
                                    {window.label}
                                  </span>
                                  <span className="shrink-0 font-medium text-foreground">
                                    {usedPercent !== undefined
                                      ? `${usedPercent.toFixed(1)}%`
                                      : window.used !== undefined &&
                                          window.limit !== undefined
                                        ? `${formatNumber(window.used, locale)} / ${formatNumber(window.limit, locale)}`
                                        : ''}
                                  </span>
                                </div>
                                {clamped !== null ? (
                                  <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                                    <div
                                      className={`h-full rounded-full ${barTone}`}
                                      style={{ width: `${clamped}%` }}
                                    />
                                  </div>
                                ) : null}
                                {window.used !== undefined &&
                                window.limit !== undefined &&
                                usedPercent !== undefined ? (
                                  <p className="text-[10px] text-muted">
                                    {formatNumber(window.used, locale)} /{' '}
                                    {formatNumber(window.limit, locale)}
                                  </p>
                                ) : null}
                                {window.resetsAt ? (
                                  <p className="text-[10px] text-muted">
                                    {t('usage.resetsAt', {
                                      time: formatResetsAt(window.resetsAt),
                                    })}
                                  </p>
                                ) : null}
                              </div>
                            );
                          })}
                          {quota.note ? (
                            <p className="text-[11px] leading-4 text-muted">
                              {quota.note}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[10px] text-muted">
                            <span className="truncate">{quota.source}</span>
                            <span>
                              {formatDateTime(
                                quota.fetchedAt,
                                locale,
                                settings.timezone,
                                settings.dateFormat,
                              )}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2 flex items-start gap-2 text-[11px] text-muted">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <span>{t('usage.limitUnavailable')}</span>
                        </div>
                      )
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
