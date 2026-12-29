'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
} from '@rumecode/ui';
import type { ModelWithProvider, ProviderModelInfo, ProviderSummary } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { describeApiError } from './provider-form-dialog';
import { useToast } from './toast';

export function ModelImportDialog({
  open,
  onOpenChange,
  providers,
  models,
  initialProviderId = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderSummary[];
  models: ModelWithProvider[];
  initialProviderId?: string | null;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [providerId, setProviderId] = React.useState('');
  const [discovered, setDiscovered] = React.useState<ProviderModelInfo[]>([]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const discover = React.useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setDiscovered([]);
    setSelected(new Set());
    try {
      const result = await api.discoverModels(id);
      setDiscovered(result.models);
      setSelected(new Set(result.models.map((model) => model.id)));
    } catch (caught) {
      setError(describeApiError(caught, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    if (!open) return;
    const nextProviderId = initialProviderId ?? providers[0]?.id ?? '';
    setProviderId(nextProviderId);
    setError(null);
    setDiscovered([]);
    setSelected(new Set());
    if (nextProviderId) void discover(nextProviderId);
  }, [discover, initialProviderId, open, providers]);

  const existingIds = React.useMemo(
    () => new Set(models.filter((model) => model.providerId === providerId).map((model) => model.modelId)),
    [models, providerId],
  );
  const selectable = discovered.filter((model) => !existingIds.has(model.id));
  const selectedNew = React.useMemo(
    () => [...selected].filter((id) => !existingIds.has(id)),
    [existingIds, selected],
  );
  const allSelected = selectable.length > 0 && selectable.every((model) => selected.has(model.id));

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const importSelected = async () => {
    const ids = selectedNew;
    if (!providerId || ids.length === 0 || importing) return;
    setImporting(true);
    setError(null);
    try {
      const result = await api.importProviderModels(providerId, ids);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['models'] }),
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ]);
      toast({
        title: t('models.importResult', {
          added: result.added.length,
          skipped: result.skipped.length,
        }),
        variant: 'success',
      });
      onOpenChange(false);
    } catch (caught) {
      setError(describeApiError(caught, t));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !importing && onOpenChange(next)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="size-4 text-accent" />
            {t('models.autoDetect')}
          </DialogTitle>
          <DialogDescription>{t('models.autoDetectDescription')}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="model-import-provider" className="text-[11px]">
            {t('models.selectProvider')}
          </Label>
          <Select
            id="model-import-provider"
            className="h-8"
            value={providerId}
            disabled={loading || importing || providers.length === 0}
            onChange={(event) => {
              const next = event.target.value;
              setProviderId(next);
              void discover(next);
            }}
          >
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </Select>
        </div>

        {error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] text-destructive">
            {error}
          </p>
        ) : null}

        <div className="rounded-md border border-border bg-background">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <span className="text-[11px] text-muted">
              {loading
                ? t('providers.fetchingModels')
                : t('models.detectedCount', { count: discovered.length })}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[10px]"
                disabled={loading || importing || selectable.length === 0}
                onClick={() =>
                  setSelected(
                    allSelected ? new Set() : new Set(selectable.map((model) => model.id)),
                  )
                }
              >
                {allSelected ? t('models.clearSelection') : t('models.selectAll')}
              </Button>
            </div>
          </div>
          <div className="max-h-[48vh] overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-8 text-[11px] text-muted">
                <Loader2 className="size-3.5 animate-spin" />
                {t('providers.fetchingModels')}
              </div>
            ) : discovered.length === 0 ? (
              <p className="px-3 py-8 text-center text-[11px] text-muted">
                {t('models.noDetected')}
              </p>
            ) : (
              discovered.map((info) => {
                const added = existingIds.has(info.id);
                return (
                  <label
                    key={info.id}
                    className={`flex cursor-pointer items-start gap-2 border-b border-border px-3 py-2 last:border-b-0 ${
                      added ? 'cursor-default opacity-60' : 'hover:bg-hover/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-3.5 shrink-0"
                      style={{ accentColor: 'var(--accent)' }}
                      checked={!added && selected.has(info.id)}
                      disabled={added || importing}
                      onChange={() => toggle(info.id)}
                      aria-label={info.displayName || info.id}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {info.displayName || info.id}
                        </span>
                        {added ? (
                          <Badge variant="outline">{t('models.alreadyAdded')}</Badge>
                        ) : null}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted">
                        {info.id}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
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
                      </span>
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={importing}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => void importSelected()}
            disabled={importing || selectedNew.length === 0 || !providerId}
          >
            {importing ? <Loader2 className="animate-spin" /> : null}
            {importing
              ? t('models.importing')
              : t('models.importSelected', { count: selectedNew.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
