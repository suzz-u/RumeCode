'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@rumecode/ui';
import type { UpdateApplyResultDto } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { describeApiError } from './provider-form-dialog';

const DISMISS_KEY = 'rumecode-update-dismissed';

export function UpdateBanner({ onOpenDetails }: { onOpenDetails: () => void }) {
  const { t } = useAppSettings();
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const [applyResult, setApplyResult] = React.useState<UpdateApplyResultDto | null>(null);
  const [restartingTimedOut, setRestartingTimedOut] = React.useState(false);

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
    refetchInterval: 30 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  React.useEffect(() => {
    if (!applyResult) return;
    let cancelled = false;
    let timer: number | undefined;
    let sawDown = false;
    let attempts = 0;
    const poll = async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const response = await fetch('/api/setup/status', { cache: 'no-store' });
        if (response.ok) {
          if (sawDown || attempts > 20) {
            window.location.reload();
            return;
          }
        } else {
          sawDown = true;
        }
      } catch {
        sawDown = true;
      }
      if (attempts >= 90) {
        setRestartingTimedOut(true);
        return;
      }
      timer = window.setTimeout(() => void poll(), 1000);
    };
    timer = window.setTimeout(() => void poll(), 2000);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [applyResult]);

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

  const applyUpdate = async () => {
    if (applying || applyResult) return;
    setApplying(true);
    setApplyError(null);
    try {
      const next = await api.applyUpdate();
      setApplyResult(next);
    } catch (error) {
      setApplyError(
        error instanceof ApiClientError && error.message
          ? error.message
          : describeApiError(error, t),
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-accent/25 bg-accent/10 px-2.5 py-1.5 text-[11px] sm:px-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-accent" />
          <span className="min-w-0 truncate font-medium text-foreground">
            {t('updateBanner.available', { version })}
          </span>
        </div>
        {applying ? (
          <span className="flex items-center gap-1 text-[10px] text-muted">
            <Loader2 className="size-3 animate-spin" />
            {t('settings.about.updateApplying')}
          </span>
        ) : null}
        {applyResult ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-success">
            <Loader2 className="size-3 animate-spin" />
            {t('settings.about.updateRestarting')}
            {restartingTimedOut ? (
              <Button
                size="sm"
                variant="outline"
                className="h-5 px-1.5 text-[10px]"
                onClick={() => window.location.reload()}
              >
                <RefreshCw />
                {t('settings.about.updateReload')}
              </Button>
            ) : null}
          </span>
        ) : null}
        {applyError ? (
          <span
            className="min-w-0 break-words text-[10px] text-destructive"
            title={applyError}
          >
            {t('settings.about.updateApplyFailed')}: {applyError}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {result.installMode === 'portable' && !applyResult ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => void applyUpdate()}
            disabled={applying}
          >
            {applying ? <Loader2 className="animate-spin" /> : <Download />}
            {applying
              ? t('settings.about.updateApplying')
              : t('settings.about.updateApply')}
          </Button>
        ) : null}
        {result.releaseUrl ? (
          <a
            href={result.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[10px] font-medium text-accent hover:bg-hover"
          >
            {t('updateBanner.details')}
            <ExternalLink className="size-3" />
          </a>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px] text-accent"
            onClick={onOpenDetails}
          >
            {t('updateBanner.details')}
          </Button>
        )}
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
