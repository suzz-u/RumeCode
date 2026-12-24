'use client';

import * as React from 'react';
import { Search, Star } from 'lucide-react';
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@rumecode/ui';
import type { ModelWithProvider } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';

export function ModelPickerDialog({
  open,
  onOpenChange,
  models,
  selectedModelId,
  onSelect,
  allowDefault = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  models: ModelWithProvider[];
  selectedModelId: string | null;
  onSelect: (modelId: string | null) => void;
  allowDefault?: boolean;
}) {
  const { t } = useAppSettings();
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const filtered = models
    .filter((model) => {
      const haystack = `${model.displayName} ${model.modelId} ${model.provider.name}`.toLowerCase();
      return haystack.includes(query.trim().toLowerCase());
    })
    .sort((left, right) => {
      if (left.isFavorite !== right.isFavorite) return left.isFavorite ? -1 : 1;
      return left.displayName.localeCompare(right.displayName);
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-0">
        <DialogHeader className="px-5 pt-5">
          <DialogTitle>{t('chat.model')}</DialogTitle>
          <DialogDescription>{t('models.search')}</DialogDescription>
        </DialogHeader>
        <div className="px-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('chat.searchModels')}
              className="pl-8"
              autoFocus
            />
          </div>
        </div>
        <div className="max-h-[55vh] overflow-y-auto px-2 pb-3">
          {allowDefault ? (
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onOpenChange(false);
              }}
              className={`mt-2 flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-hover ${
                selectedModelId === null ? 'bg-accent/10 text-accent' : 'text-foreground'
              }`}
            >
              <span>{t('chat.modelDefault')}</span>
            </button>
          ) : null}
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted">{t('models.noModels')}</p>
          ) : null}
          {filtered.map((model) => {
            const selected = selectedModelId === model.id;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => {
                  onSelect(model.id);
                  onOpenChange(false);
                }}
                className={`flex w-full items-start justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-hover ${
                  selected ? 'bg-accent/10' : ''
                }`}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    {model.isFavorite ? <Star className="size-3.5 fill-warning text-warning" /> : null}
                    <span className="truncate">{model.displayName}</span>
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-[10px] text-muted">
                    {model.modelId} · {model.provider.name}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {!model.provider.enabled ? (
                    <Badge variant="warning">{t('status.paused')}</Badge>
                  ) : null}
                  <span className="text-[10px] text-muted">
                    {(model.contextWindow / 1000).toFixed(0)}k
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
