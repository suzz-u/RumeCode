'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Badge, Button } from '@rumecode/ui';
import {
  APP_VERSION,
  formatBytes,
  type UpdateApplyResultDto,
  type UpdateCheckResult,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { describeApiError } from './provider-form-dialog';

function updateErrorKey(code: string): MessageKey | null {
  if (code === 'RELEASE_NOT_FOUND') return 'settings.about.updateNoRelease';
  if (code === 'UPDATE_RATE_LIMITED') return 'errors.rateLimited';
  if (code === 'UPDATE_CHECK_TIMEOUT') return 'errors.timeout';
  return null;
}

export function UpdateCheckCard() {
  const { t, locale, settings } = useAppSettings();
  const [result, setResult] = React.useState<UpdateCheckResult | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [requestError, setRequestError] = React.useState<string | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const [applyResult, setApplyResult] = React.useState<UpdateApplyResultDto | null>(null);
  const [restartingTimedOut, setRestartingTimedOut] = React.useState(false);
  const startedRef = React.useRef(false);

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

  const run = React.useCallback(async (force: boolean) => {
    setLoading(true);
    setRequestError(null);
    try {
      const next = await api.checkUpdates(force);
      setResult(next);
    } catch (error) {
      setRequestError(
        error instanceof Error ? error.message : t('settings.about.updateFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run(false);
  }, [run]);

  const currentVersion = result?.currentVersion ?? APP_VERSION;
  const errorKey = result?.error ? updateErrorKey(result.error.code) : null;
  const assets = result?.assets ?? [];

  return (
    <div className="mt-4 rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-foreground">
              {t('settings.about.updates')}
            </p>
            <Badge variant="outline">v{currentVersion}</Badge>
          </div>
          <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
            {t('settings.about.updateNote')}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7"
          onClick={() => void run(true)}
          disabled={loading}
        >
          {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {loading
            ? t('settings.about.updateChecking')
            : t('settings.about.updateCheck')}
        </Button>
      </div>

      <div className="mt-3">
        {requestError ? (
          <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            <div className="min-w-0">
              <p className="font-medium text-destructive">
                {t('settings.about.updateFailed')}
              </p>
              <p className="mt-0.5 break-words text-muted">{requestError}</p>
            </div>
          </div>
        ) : null}

        {!requestError && loading && !result ? (
          <p className="text-[11px] text-muted">
            {t('settings.about.updateChecking')}
          </p>
        ) : null}

        {result?.error ? (
          <div className="flex items-start gap-2 rounded-md border border-warning/25 bg-warning/5 px-2.5 py-2 text-xs">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <div className="min-w-0">
              <p className="font-medium text-warning">
                {errorKey
                  ? t(errorKey)
                  : t('settings.about.updateFailed')}
              </p>
              {!errorKey && result.error.message ? (
                <p className="mt-0.5 break-words text-muted">
                  {result.error.message}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {result && !result.error && result.updateAvailable && result.latestVersion ? (
          <div className="space-y-2.5 rounded-md border border-accent/30 bg-accent/5 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-accent">
                {t('settings.about.updateAvailable', {
                  version: result.latestVersion,
                })}
              </p>
              {result.releaseUrl ? (
                <a
                  href={result.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                >
                  {t('settings.about.updateOpenRelease')}
                  <ExternalLink className="size-3" />
                </a>
              ) : null}
            </div>
            {result.releaseName ? (
              <p className="text-[11px] text-foreground">{result.releaseName}</p>
            ) : null}
            {result.publishedAt ? (
              <p className="text-[10px] text-muted">
                {t('settings.about.updateLatest')} ·{' '}
                {formatDateTime(
                  Date.parse(result.publishedAt),
                  locale,
                  settings.timezone,
                  settings.dateFormat,
                )}
              </p>
            ) : null}
            {result.notes ? (
              <div>
                <p className="mb-1 text-[10px] font-medium text-muted">
                  {t('settings.about.updateReleaseNotes')}
                </p>
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded border border-border bg-surface px-2.5 py-2 font-mono text-[10px] leading-4 text-muted">
                  {result.notes}
                </pre>
              </div>
            ) : null}
            {assets.length > 0 ? (
              <div>
                <p className="mb-1 text-[10px] font-medium text-muted">
                  {t('settings.about.updateAssets')}
                </p>
                <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                  {assets.map((asset) => (
                    <a
                      key={asset.name}
                      href={asset.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 rounded border border-border bg-surface px-2 py-1 text-[10px] text-foreground hover:bg-hover"
                    >
                      <span className="min-w-0 truncate font-mono">{asset.name}</span>
                      <span className="shrink-0 text-muted">
                        {asset.size > 0 ? formatBytes(asset.size) : ''}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
            {result.installMode === 'portable' ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    className="h-7"
                    onClick={() => void applyUpdate()}
                    disabled={applying || Boolean(applyResult)}
                  >
                    {applying ? <Loader2 className="animate-spin" /> : <Download />}
                    {applying
                      ? t('settings.about.updateApplying')
                      : t('settings.about.updateApply')}
                  </Button>
                  <span className="text-[10px] text-muted">
                    {t('settings.about.updateRestartAuto')}
                  </span>
                </div>
                {applyError ? (
                  <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] text-destructive">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      {t('settings.about.updateApplyFailed')} — {applyError}
                    </span>
                  </div>
                ) : null}
                {applyResult ? (
                  <div className="rounded-md border border-success/30 bg-success/5 px-2.5 py-2 text-[11px] text-success">
                    <p className="font-medium">
                      {t('settings.about.updateApplied', {
                        version: applyResult.updatedTo,
                      })}
                    </p>
                    {restartingTimedOut ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-muted">
                        <span>{t('settings.about.updateRestarting')}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => window.location.reload()}
                        >
                          <RefreshCw />
                          {t('settings.about.updateReload')}
                        </Button>
                      </div>
                    ) : (
                      <p className="mt-0.5 flex items-center gap-1.5 text-muted">
                        <Loader2 className="size-3 animate-spin" />
                        {t('settings.about.updateRestarting')}
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="rounded-md border border-border bg-surface px-2.5 py-2 text-[10px] leading-4 text-muted">
                {t('settings.about.updatePortableOnly')}
              </p>
            )}
            <div className="space-y-1 border-t border-border pt-2 text-[10px] leading-4 text-muted">
              {result.installMode === 'docker' ? (
                <p>{t('settings.about.updateHowToDocker')}</p>
              ) : null}
              {result.installMode === 'source' ? (
                <p>{t('settings.about.updateHowToSource')}</p>
              ) : null}
              {result.installMode === 'portable' ? (
                <p>{t('settings.about.updateHowToPortable')}</p>
              ) : null}
            </div>
          </div>
        ) : null}

        {result && !result.error && !result.updateAvailable ? (
          <div className="flex items-center gap-2 text-xs text-success">
            <CheckCircle2 className="size-3.5 shrink-0" />
            <span>{t('settings.about.updateUpToDate')}</span>
          </div>
        ) : null}

        {result ? (
          <p className="mt-2 text-[10px] text-muted">
            {t('settings.about.updateCheckedAt', {
              time: formatDateTime(
                result.checkedAt,
                locale,
                settings.timezone,
                settings.dateFormat,
              ),
            })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
