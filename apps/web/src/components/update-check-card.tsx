'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Badge, Button } from '@rumecode/ui';
import {
  APP_VERSION,
  formatBytes,
  type UpdateCheckResult,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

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
  const startedRef = React.useRef(false);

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
            <div className="space-y-1 border-t border-border pt-2 text-[10px] leading-4 text-muted">
              <p>{t('settings.about.updateHowToDocker')}</p>
              <p>{t('settings.about.updateHowToPortable')}</p>
              <p>{t('settings.about.updateHowToSource')}</p>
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
