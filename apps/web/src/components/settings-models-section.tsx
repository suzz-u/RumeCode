'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Skeleton,
  Tooltip,
} from '@rumecode/ui';
import type { ModelWithProvider } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { ConfirmDialog } from './confirm-dialog';
import { ModelFormDialog } from './model-form-dialog';
import { ModelImportDialog } from './model-import-dialog';
import { describeApiError } from './provider-form-dialog';
import { useToast } from './toast';

export function SettingsModelsSection({
  defaultModelId,
  defaultFallbackModelId,
}: {
  defaultModelId: string | null;
  defaultFallbackModelId: string | null;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    staleTime: 15_000,
  });
  const providersQuery = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
    staleTime: 15_000,
  });
  const models = modelsQuery.data?.models ?? [];
  const providers = providersQuery.data?.providers ?? [];

  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<ModelWithProvider | null>(null);
  const [deleting, setDeleting] = React.useState<ModelWithProvider | null>(null);
  const [favoriteBusyId, setFavoriteBusyId] = React.useState<string | null>(null);
  const [defaultBusyId, setDefaultBusyId] = React.useState<string | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return models
      .filter((model) => {
        if (!needle) return true;
        return `${model.displayName} ${model.modelId} ${model.provider.name}`
          .toLowerCase()
          .includes(needle);
      })
      .sort((left, right) => {
        if (left.isFavorite !== right.isFavorite) return left.isFavorite ? -1 : 1;
        return left.displayName.localeCompare(right.displayName);
      });
  }, [models, query]);

  const refreshModels = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['models'] }),
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
      queryClient.invalidateQueries({ queryKey: ['projects'] }),
    ]);
  };

  const toggleFavorite = async (model: ModelWithProvider) => {
    setFavoriteBusyId(model.id);
    try {
      await api.updateModel(model.id, { isFavorite: !model.isFavorite });
      await queryClient.invalidateQueries({ queryKey: ['models'] });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setFavoriteBusyId(null);
    }
  };

  const makeDefault = async (model: ModelWithProvider) => {
    setDefaultBusyId(model.id);
    try {
      await api.updateSettings({ defaultModelId: model.id });
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast({
        title: t('models.makeDefault'),
        description: model.displayName,
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: t('errors.generic'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setDefaultBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            {t('models.title')}
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted">
            {t('settings.modelsDescription')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setImportOpen(true)}
            disabled={providers.length === 0}
          >
            <Search />
            {t('models.autoDetect')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus />
            {t('models.add')}
          </Button>
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('models.search')}
          className="pl-8"
        />
      </div>

      {modelsQuery.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}

      {!modelsQuery.isLoading && models.length === 0 ? (
        <div className="rounded-md border border-border bg-background p-5 text-center">
          <p className="text-sm font-medium text-foreground">{t('models.noModels')}</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">
            {t('models.noModelsHint')}
          </p>
          <Button
            className="mt-3"
            size="sm"
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus />
            {t('models.add')}
          </Button>
        </div>
      ) : null}

      {!modelsQuery.isLoading && models.length > 0 && filtered.length === 0 ? (
        <p className="rounded-md border border-border bg-background px-3 py-6 text-center text-xs text-muted">
          {t('sidebar.noResults')}
        </p>
      ) : null}

      <div className="space-y-2">
        {filtered.map((model) => {
          const isDefault = defaultModelId === model.id;
          const isFallback = defaultFallbackModelId === model.id;
          return (
            <div
              key={model.id}
              className="rounded-md border border-border bg-background p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {model.isFavorite ? (
                      <Star className="size-3.5 shrink-0 fill-warning text-warning" />
                    ) : null}
                    <p className="truncate text-sm font-semibold text-foreground">
                      {model.displayName}
                    </p>
                  </div>
                  <p className="mt-0.5 break-all font-mono text-[10px] leading-4 text-muted">
                    {model.modelId} · {model.provider.name}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip
                    content={
                      model.isFavorite ? t('models.unfavorite') : t('models.favorite')
                    }
                  >
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-7"
                      onClick={() => void toggleFavorite(model)}
                      disabled={favoriteBusyId === model.id}
                      aria-label={
                        model.isFavorite ? t('models.unfavorite') : t('models.favorite')
                      }
                    >
                      {favoriteBusyId === model.id ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Star
                          className={
                            model.isFavorite ? 'fill-warning text-warning' : ''
                          }
                        />
                      )}
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('models.edit')}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-7"
                      onClick={() => {
                        setCreating(false);
                        setEditing(model);
                      }}
                      aria-label={t('models.edit')}
                    >
                      <Pencil />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('models.delete')}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 text-destructive"
                      onClick={() => setDeleting(model)}
                      aria-label={t('models.delete')}
                    >
                      <Trash2 />
                    </Button>
                  </Tooltip>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {isDefault ? <Badge variant="default">{t('models.default')}</Badge> : null}
                {isFallback ? (
                  <Badge variant="outline">{t('models.fallback')}</Badge>
                ) : null}
                {model.isFavorite ? (
                  <Badge variant="warning">{t('models.favorite')}</Badge>
                ) : null}
                {!model.provider.enabled ? (
                  <Badge variant="warning">{t('providers.disabled')}</Badge>
                ) : null}
                <Badge variant="neutral">
                  {(model.contextWindow / 1000).toFixed(0)}k
                </Badge>
                {model.toolCalling ? (
                  <Badge variant="outline">{t('models.toolCalling')}</Badge>
                ) : null}
                {model.vision ? (
                  <Badge variant="outline">{t('models.vision')}</Badge>
                ) : null}
                {model.reasoningEffort ? (
                  <Badge variant="outline">
                    {t('models.reasoningEffort')} · {model.reasoningEffort}
                  </Badge>
                ) : null}
              </div>

              {!isDefault ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2.5 h-7"
                  onClick={() => void makeDefault(model)}
                  disabled={defaultBusyId === model.id}
                >
                  {defaultBusyId === model.id ? (
                    <Loader2 className="animate-spin" />
                  ) : null}
                  {t('models.makeDefault')}
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      <ModelImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        providers={providers}
        models={models}
      />

      <ModelFormDialog
        open={creating || Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
        model={editing}
        providers={providers}
        models={models}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('models.delete')}
        description={t('models.deleteConfirm')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await api.deleteModel(deleting.id);
            await refreshModels();
            toast({
              title: t('models.delete'),
              description: deleting.displayName,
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
