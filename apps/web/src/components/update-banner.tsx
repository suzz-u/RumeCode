'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Sparkles, X } from 'lucide-react';
import { Button } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';

const DISMISS_KEY = 'rumecode-update-dismissed';

export function UpdateBanner({ onOpenDetails }: { onOpenDetails: () => void }) {
  const { t } = useAppSettings();
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(DISMISS_KEY));
    } catch {
      // Local storage can be unavailable in private browsing modes.
    }
    setReady(true);
  }, []);

  const updatesQuery = useQuery({
    queryKey: ['update-banner-check'],
    queryFn: () => api.checkUpdates(false),
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const result = updatesQuery.data;
  const version = result?.latestVersion ?? null;
  if (!ready || !result || result.error || !result.updateAvailable || !version) {
    return null;
  }
  if (dismissed === version) return null;

  const dismiss = () => {
    setDismissed(version);
    try {
      window.localStorage.setItem(DISMISS_KEY, version);
    } catch {
      // Best effort only.
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-accent/25 bg-accent/10 px-2.5 py-1.5 text-[11px] sm:px-3">
      <div className="flex min-w-0 items-center gap-2">
        <Sparkles className="size-3.5 shrink-0 text-accent" />
        <span className="min-w-0 truncate font-medium text-foreground">
          {t('updateBanner.available', { version })}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[10px] text-accent"
          onClick={onOpenDetails}
        >
          {t('updateBanner.details')}
          <ArrowRight />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-6"
          onClick={dismiss}
          aria-label={t('updateBanner.dismiss')}
          title={t('updateBanner.dismiss')}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
