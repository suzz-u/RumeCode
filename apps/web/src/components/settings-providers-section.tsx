'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Skeleton,
  Tooltip,
} from '@rumecode/ui';
import {
  getProviderPreset,
  type ProviderModelInfo,
  type ProviderSummary,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, type ProviderTestResponse } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { ConfirmDialog } from './confirm-dialog';
import { ModelFormDialog } from './model-form-dialog';
import { describeApiError, ProviderFormDialog } from './provider-form-dialog';
import { useToast } from './toast';

function testResultKey(result: ProviderTestResponse): MessageKey | null {
  if (result.ok) return null;
  return errorTranslationKey(result.error?.code ?? 'PROVIDER_ERROR') as MessageKey;
}

export function SettingsProvidersSection() {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const providersQuery = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
    staleTime: 10_000,
  });
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    staleTime: 15_000,
  });
  const providers = providersQuery.data?.providers ?? [];
  const models = modelsQuery.data?.models ?? [];

  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ProviderSummary | null>(null);
  const [deleting, setDeleting] = React.useState<ProviderSummary | null>(null);
  const [testingId, setTestingId] = React.useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = React.useState<string | null>(null);
  const [testResults, setTestResults] = React.useState<Record<string, ProviderTestResponse>>({});
  const [discovered, setDiscovered] = React.useState<{
    provider: ProviderSummary;
    models: ProviderModelInfo[];
  } | null>(null);
  const [modelInitial, setModelInitial] = React.useState<{
    providerId: string;
    model: ProviderModelInfo | null;
  } | null>(null);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['providers'] }),
      queryClient.invalidateQueries({ queryKey: ['models'] }),
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
      queryClient.invalidateQueries({ queryKey: ['projects'] }),
    ]);
  };

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (provider: ProviderSummary) => {
    setEditing(provider);
    setFormOpen(true);
  };

  const runTest = async (provider: ProviderSummary) => {
    setTestingId(provider.id);
    try {
      const result = await api.testProvider(provider.id);
      setTestResults((current) => ({ ...current, [provider.id]: result }));
      if (result.ok) {
        const count = result.models?.length ?? 0;
        toast({
          title:
            count > 0
              ? t('providers.testSuccess', { count })
              : t('providers.testNoModels'),
          variant: 'success',
        });
      } else {
        const key = errorTranslationKey(
          result.error?.code ?? 'PROVIDER_ERROR',
        ) as MessageKey;
        toast({
          title: t('providers.testFailed'),
          description:
            key !== 'errors.generic'
              ? t(key)
              : result.error?.message ?? t('errors.generic'),
          variant: 'error',
        });
      }
    } catch (error) {
      toast({
        title: t('providers.testFailed'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setTestingId(null);
    }
  };

  const discoverModels = async (provider: ProviderSummary) => {
    setDiscoveringId(provider.id);
    try {
      const result = await api.discoverModels(provider.id);
      setDiscovered({ provider, models: result.models });
      toast({
        title: t('providers.modelsFetched'),
        description: t('providers.fetchedModels', { count: result.models.length }),
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setDiscoveringId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            {t('providers.title')}
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted">
            {t('settings.subtitle')}
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus />
          {t('providers.add')}
        </Button>
      </div>

      {providersQuery.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : null}

      {!providersQuery.isLoading && providers.length === 0 ? (
        <div className="rounded-md border border-border bg-background p-5 text-center">
          <p className="text-sm font-medium text-foreground">{t('providers.noProviders')}</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">
            {t('providers.noProvidersHint')}
          </p>
          <Button className="mt-3" size="sm" onClick={openCreate}>
            <Plus />
            {t('providers.add')}
          </Button>
        </div>
      ) : null}

      <div className="space-y-2.5">
        {providers.map((provider) => {
          const preset = getProviderPreset(provider.preset);
          const testResult = testResults[provider.id] ?? null;
          const testFailure =
            testResult && !testResult.ok ? testResult.error ?? null : null;
          const failureKey = testResult ? testResultKey(testResult) : null;
          const keyStatus = provider.hasApiKey
            ? provider.apiKeyLast4
              ? t('providers.keyLast4', { last4: provider.apiKeyLast4 })
              : t('common.enabled')
            : preset.requiresApiKey
              ? t('providers.keyNotSaved')
              : t('providers.noKeyRequired');
          return (
            <div
              key={provider.id}
              className="rounded-md border border-border bg-background p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {provider.name}
                    </p>
                    <Badge variant={provider.enabled ? 'success' : 'neutral'}>
                      {provider.enabled ? t('common.enabled') : t('common.disabled')}
                    </Badge>
                  </div>
                  <p className="mt-0.5 break-all font-mono text-[10px] leading-4 text-muted">
                    {provider.baseUrl}
                  </p>
                </div>
                <Tooltip content={t('providers.delete')}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-7 shrink-0 text-destructive"
                    onClick={() => setDeleting(provider)}
                    aria-label={t('providers.delete')}
                  >
                    <Trash2 />
                  </Button>
                </Tooltip>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">{preset.label}</Badge>
                <Badge variant="neutral">{provider.adapter}</Badge>
                <Badge variant={provider.hasApiKey ? 'success' : preset.requiresApiKey ? 'warning' : 'outline'}>
                  {keyStatus}
                </Badge>
                {provider.customHeaderNames.length > 0 ? (
                  <Badge variant="outline">
                    {t('providers.customHeaders')} · {provider.customHeaderNames.length}
                  </Badge>
                ) : null}
                {provider.proxyUrl ? (
                  <Badge variant="outline">{t('providers.proxy')}</Badge>
                ) : null}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7"
                  onClick={() => openEdit(provider)}
                >
                  <Pencil />
                  {t('common.edit')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-7"
                  onClick={() => void runTest(provider)}
                  disabled={testingId === provider.id}
                >
                  {testingId === provider.id ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <Zap />
                  )}
                  {testingId === provider.id ? t('providers.testing') : t('providers.test')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7"
                  onClick={() => void discoverModels(provider)}
                  disabled={discoveringId === provider.id}
                >
                  {discoveringId === provider.id ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <RefreshCw />
                  )}
                  {discoveringId === provider.id
                    ? t('providers.fetchingModels')
                    : t('providers.fetchModels')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => setModelInitial({ providerId: provider.id, model: null })}
                >
                  <Plus />
                  {t('models.addFromProvider')}
                </Button>
              </div>

              {testResult ? (
                <div
                  className={`mt-2.5 rounded-md border p-2.5 text-xs ${
                    testResult.ok
                      ? 'border-success/30 bg-success/5'
                      : 'border-destructive/30 bg-destructive/5'
                  }`}
                >
                  {testResult.ok ? (
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
                      <div className="min-w-0">
                        <p className="font-medium text-success">
                          {testResult.models && testResult.models.length > 0
                            ? t('providers.testSuccess', { count: testResult.models.length })
                            : t('providers.testNoModels')}
                        </p>
                        {testResult.message ? (
                          <p className="mt-0.5 break-words text-muted">{testResult.message}</p>
                        ) : null}
                      </div>
                    </div>
                  ) : testFailure ? (
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                      <div className="min-w-0">
                        <p className="font-medium text-destructive">
                          {t('providers.testFailed')}
                        </p>
                        <p className="mt-0.5 break-words text-muted">
                          {failureKey && failureKey !== 'errors.generic'
                            ? t(failureKey)
                            : testFailure.message}
                        </p>
                        {testFailure.details ? (
                          <p className="mt-0.5 break-words text-[11px] text-muted">
                            {testFailure.details}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <ProviderFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        provider={editing}
      />

      <Dialog
        open={Boolean(discovered)}
        onOpenChange={(open) => {
          if (!open) setDiscovered(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('providers.fetchModels')}</DialogTitle>
            <DialogDescription>
              {discovered
                ? t('models.fetchedFrom', { provider: discovered.provider.name })
                : ''}
            </DialogDescription>
          </DialogHeader>
          {discovered ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="success">
                  {t('providers.fetchedModels', { count: discovered.models.length })}
                </Badge>
                <span className="text-[11px] text-muted">{t('providers.modelsFetched')}</span>
              </div>
              <div className="max-h-[55vh] overflow-y-auto rounded-md border border-border">
                {discovered.models.length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted">
                    {t('setup.test.noModels')}
                  </p>
                ) : null}
                {discovered.models.map((info) => (
                  <div
                    key={info.id}
                    className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">
                        {info.displayName || info.id}
                      </p>
                      <p className="truncate font-mono text-[10px] text-muted">{info.id}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {info.contextWindow ? (
                          <Badge variant="neutral">
                            {(info.contextWindow / 1000).toFixed(0)}k
                          </Badge>
                        ) : null}
                        {info.supportsTools ? (
                          <Badge variant="outline">{t('models.toolCalling')}</Badge>
                        ) : null}
                        {info.inputModalities?.includes('image') ? (
                          <Badge variant="outline">{t('models.vision')}</Badge>
                        ) : null}
                        {info.reasoningEfforts && info.reasoningEfforts.length > 0 ? (
                          <Badge variant="outline">{t('models.reasoningEffort')}</Badge>
                        ) : null}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0"
                      onClick={() => {
                        const providerId = discovered.provider.id;
                        setDiscovered(null);
                        setModelInitial({ providerId, model: info });
                      }}
                    >
                      {t('models.useFetched')}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <ModelFormDialog
        open={Boolean(modelInitial)}
        onOpenChange={(open) => {
          if (!open) setModelInitial(null);
        }}
        model={null}
        providers={providers}
        models={models}
        initial={modelInitial?.model ?? null}
        initialProviderId={modelInitial?.providerId ?? null}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('providers.delete')}
        description={t('providers.deleteConfirm', { name: deleting?.name ?? '' })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await api.deleteProvider(deleting.id);
            await refreshAll();
            toast({
              title: t('providers.delete'),
              description: deleting.name,
              variant: 'success',
            });
            setDeleting(null);
          } catch (error) {
            toast({
              title: t('errors.generic'),
              description: describeApiError(error, t),
              variant: 'error',
            });
          }
        }}
      />
    </div>
  );
}
