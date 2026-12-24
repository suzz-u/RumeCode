'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  Switch,
  Textarea,
} from '@rumecode/ui';
import {
  PROVIDER_ADAPTERS,
  PROVIDER_PRESETS,
  getProviderPreset,
  type ProviderAdapterKind,
  type ProviderPresetId,
  type ProviderSummary,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError, type ProviderTestResponse } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { useToast } from './toast';

type Translator = (
  key: MessageKey,
  values?: Record<string, string | number>,
) => string;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function parseHeaderLines(
  text: string,
): { ok: true; headers: Record<string, string> } | { ok: false } {
  const headers: Record<string, string> = {};
  if (!text.trim()) return { ok: true, headers };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    if (separator <= 0) return { ok: false };
    const name = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (!name || !value) return { ok: false };
    if (name.length > 128) return { ok: false };
    if (/[\r\n\u0000]/.test(name) || /[\r\n\u0000]/.test(value)) return { ok: false };
    if (value.length > 4096) return { ok: false };
    headers[name] = value;
  }
  if (Object.keys(headers).length > 20) return { ok: false };
  return { ok: true, headers };
}

export function describeApiError(error: unknown, t: Translator): string {
  if (error instanceof ApiClientError) {
    const key = errorTranslationKey(error.code) as MessageKey;
    const translated = t(key);
    if (key !== 'errors.generic') {
      return error.details ? `${translated} — ${error.details}` : translated;
    }
    return error.details ? `${error.message} — ${error.details}` : error.message;
  }
  return error instanceof Error ? error.message : t('errors.generic');
}

const ADAPTER_LABELS: Record<ProviderAdapterKind, string> = {
  openai: 'OpenAI Compatible',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini',
};

export function ProviderFormDialog({
  open,
  onOpenChange,
  provider,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: ProviderSummary | null;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const initialPreset = PROVIDER_PRESETS[0]!;

  const [name, setName] = React.useState('');
  const [presetId, setPresetId] = React.useState<ProviderPresetId>(initialPreset.id);
  const [adapter, setAdapter] = React.useState<ProviderAdapterKind>(initialPreset.adapter);
  const [baseUrl, setBaseUrl] = React.useState('');
  const [apiKey, setApiKey] = React.useState('');
  const [clearApiKey, setClearApiKey] = React.useState(false);
  const [headersText, setHeadersText] = React.useState('');
  const [removeHeaders, setRemoveHeaders] = React.useState(false);
  const [proxyUrl, setProxyUrl] = React.useState('');
  const [enabled, setEnabled] = React.useState(true);
  const [testing, setTesting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [testResult, setTestResult] = React.useState<ProviderTestResponse | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    if (provider) {
      setName(provider.name);
      setPresetId(provider.preset);
      setAdapter(provider.adapter);
      setBaseUrl(provider.baseUrl);
      setApiKey('');
      setClearApiKey(false);
      setHeadersText('');
      setRemoveHeaders(false);
      setProxyUrl(provider.proxyUrl ?? '');
      setEnabled(provider.enabled);
    } else {
      const preset = PROVIDER_PRESETS[0]!;
      setName(preset.label);
      setPresetId(preset.id);
      setAdapter(preset.adapter);
      setBaseUrl(preset.baseUrl);
      setApiKey('');
      setClearApiKey(false);
      setHeadersText('');
      setRemoveHeaders(false);
      setProxyUrl('');
      setEnabled(true);
    }
    setTestResult(null);
    setFormError(null);
    setTesting(false);
    setSaving(false);
  }, [open, provider]);

  const preset = getProviderPreset(presetId);
  const effectiveAdapter = presetId === 'custom' ? adapter : preset.adapter;
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  const trimmedProxyUrl = proxyUrl.trim().replace(/\/+$/, '');
  const baseUrlValid = isHttpUrl(trimmedBaseUrl);
  const proxyUrlValid = trimmedProxyUrl === '' || isHttpUrl(trimmedProxyUrl);
  const headersParsed = React.useMemo(() => parseHeaderLines(headersText), [headersText]);
  const headersDirty = headersText.trim().length > 0 || removeHeaders;
  const headersValid = headersParsed.ok;
  const busy = saving || testing;
  const canSubmit = baseUrlValid && proxyUrlValid && headersValid && !busy;

  const choosePreset = (nextId: ProviderPresetId) => {
    const current = getProviderPreset(presetId);
    const next = getProviderPreset(nextId);
    setPresetId(nextId);
    setAdapter(next.adapter);
    if (!provider) {
      setName(next.label);
      setBaseUrl(next.baseUrl);
    } else {
      if (!name.trim() || name === current.label) setName(next.label);
      if (baseUrl === current.baseUrl && next.baseUrl) setBaseUrl(next.baseUrl);
    }
    setTestResult(null);
  };

  const finalName = name.trim() || preset.label;

  const draftMatchesSaved = Boolean(
    provider &&
      finalName === provider.name &&
      presetId === provider.preset &&
      effectiveAdapter === provider.adapter &&
      trimmedBaseUrl === provider.baseUrl &&
      !apiKey.trim() &&
      !clearApiKey &&
      trimmedProxyUrl === (provider.proxyUrl ?? '') &&
      enabled === provider.enabled &&
      !headersDirty,
  );

  const runTest = async () => {
    if (!baseUrlValid || !proxyUrlValid || !headersValid) return;
    setTesting(true);
    setFormError(null);
    setTestResult(null);
    try {
      let result: ProviderTestResponse;
      if (provider && draftMatchesSaved) {
        result = await api.testProvider(provider.id);
      } else {
        result = await api.testProviderDraft({
          name: finalName,
          preset: presetId,
          adapter: effectiveAdapter,
          baseUrl: trimmedBaseUrl,
          apiKey: apiKey.trim(),
          ...(headersParsed.ok ? { customHeaders: headersParsed.headers } : {}),
          proxyUrl: trimmedProxyUrl || null,
          enabled,
        });
      }
      setTestResult(result);
    } catch (error) {
      setTestResult({
        ok: false,
        error: {
          code: error instanceof ApiClientError ? error.code : 'PROVIDER_ERROR',
          message: error instanceof Error ? error.message : t('errors.generic'),
          details: error instanceof ApiClientError ? error.details : null,
          providerCode: error instanceof ApiClientError ? error.providerCode : null,
          providerStatus: error instanceof ApiClientError ? error.providerStatus : null,
          retryable: error instanceof ApiClientError ? Boolean(error.retryable) : false,
        },
      });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setFormError(null);
    try {
      if (provider) {
        const patch: Record<string, unknown> = {
          name: finalName,
          preset: presetId,
          adapter: effectiveAdapter,
          baseUrl: trimmedBaseUrl,
          proxyUrl: trimmedProxyUrl || null,
          enabled,
        };
        if (apiKey.trim()) patch.apiKey = apiKey.trim();
        if (clearApiKey && !apiKey.trim()) patch.clearApiKey = true;
        if (headersDirty && headersParsed.ok) patch.customHeaders = headersParsed.headers;
        await api.updateProvider(provider.id, patch);
      } else {
        await api.createProvider({
          name: finalName,
          preset: presetId,
          adapter: effectiveAdapter,
          baseUrl: trimmedBaseUrl,
          apiKey: apiKey.trim(),
          customHeaders: headersParsed.ok ? headersParsed.headers : {},
          proxyUrl: trimmedProxyUrl || null,
          enabled,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['providers'] });
      await queryClient.invalidateQueries({ queryKey: ['models'] });
      toast({ title: t('app.saved'), description: finalName, variant: 'success' });
      onOpenChange(false);
    } catch (error) {
      const message = describeApiError(error, t);
      setFormError(message);
      toast({ title: t('errors.generic'), description: message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const testFailure =
    testResult && !testResult.ok ? testResult.error ?? null : null;
  const testFailureKey = testFailure
    ? (errorTranslationKey(testFailure.code) as MessageKey)
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{provider ? t('providers.edit') : t('providers.add')}</DialogTitle>
          <DialogDescription>{t('providers.presetHint')}</DialogDescription>
        </DialogHeader>
        <form
          id="provider-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          className="grid gap-3"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="provider-preset">{t('providers.choosePreset')}</Label>
            <Select
              id="provider-preset"
              value={presetId}
              onChange={(event) => choosePreset(event.target.value as ProviderPresetId)}
              disabled={busy}
            >
              {PROVIDER_PRESETS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
            <p className="text-[11px] leading-4 text-muted">{t('providers.presetHint')}</p>
            {preset.note ? (
              <p className="text-[11px] leading-4 text-muted">{preset.note}</p>
            ) : null}
            {preset.docsUrl ? (
              <a
                href={preset.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
              >
                <ExternalLink className="size-3" />
                {t('providers.docs')}
              </a>
            ) : null}
          </div>

          {presetId === 'custom' ? (
            <div className="grid gap-1.5">
              <Label htmlFor="provider-adapter">{t('providers.adapter')}</Label>
              <Select
                id="provider-adapter"
                value={adapter}
                onChange={(event) =>
                  setAdapter(event.target.value as ProviderAdapterKind)
                }
                disabled={busy}
              >
                {PROVIDER_ADAPTERS.map((item) => (
                  <option key={item} value={item}>
                    {ADAPTER_LABELS[item]}
                  </option>
                ))}
              </Select>
              <p className="text-[11px] leading-4 text-muted">{t('providers.customNote')}</p>
            </div>
          ) : null}

          <div className="grid gap-1.5">
            <Label htmlFor="provider-name">{t('providers.name')}</Label>
            <Input
              id="provider-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('providers.namePlaceholder')}
              maxLength={80}
              disabled={busy}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="provider-base-url">{t('providers.baseUrl')}</Label>
            <Input
              id="provider-base-url"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder={t('providers.baseUrlPlaceholder')}
              className={!baseUrlValid ? 'border-destructive' : undefined}
              disabled={busy}
            />
            <p className="text-[11px] leading-4 text-muted">{t('setup.apiKey.baseUrlHint')}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="provider-api-key">{t('providers.apiKey')}</Label>
            <Input
              id="provider-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value);
                if (event.target.value.trim()) setClearApiKey(false);
              }}
              placeholder={
                provider?.hasApiKey
                  ? t('providers.apiKeyKeep')
                  : preset.requiresApiKey
                    ? t('setup.apiKey.placeholder')
                    : t('providers.noKeyRequired')
              }
              disabled={busy || clearApiKey}
            />
            {provider?.hasApiKey && provider.apiKeyLast4 ? (
              <p className="text-[11px] leading-4 text-muted">
                {t('providers.keyLast4', { last4: provider.apiKeyLast4 })}
              </p>
            ) : null}
            {provider?.hasApiKey ? (
              <div className="flex items-center gap-2">
                <Switch
                  id="provider-clear-key"
                  checked={clearApiKey}
                  onCheckedChange={(checked) => {
                    setClearApiKey(checked);
                    if (checked) setApiKey('');
                  }}
                  disabled={busy}
                />
                <Label htmlFor="provider-clear-key">{t('providers.apiKeyRemove')}</Label>
              </div>
            ) : null}
            <p className="text-[11px] leading-4 text-muted">{t('settings.apiKeysNote')}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="provider-headers">{t('providers.customHeaders')}</Label>
            {provider && provider.customHeaderNames.length > 0 && !removeHeaders ? (
              <p className="text-[11px] leading-4 text-muted">
                {t('providers.headersSavedHint', {
                  names: provider.customHeaderNames.join(', '),
                })}
              </p>
            ) : null}
            <Textarea
              id="provider-headers"
              value={headersText}
              onChange={(event) => {
                setHeadersText(event.target.value);
                if (event.target.value.trim()) setRemoveHeaders(false);
              }}
              placeholder="X-Custom-Header: value"
              className={!headersValid ? 'border-destructive' : undefined}
              disabled={busy}
            />
            <p className="text-[11px] leading-4 text-muted">
              {t('providers.customHeadersHint')}
            </p>
            {!headersValid ? (
              <p className="text-[11px] text-destructive">
                {t('providers.headersInvalid')}
              </p>
            ) : null}
            {provider && provider.customHeaderNames.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 self-start px-2 text-[11px]"
                onClick={() => {
                  setHeadersText('');
                  setRemoveHeaders(true);
                }}
                disabled={busy || removeHeaders}
              >
                {t('common.remove')}
              </Button>
            ) : null}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="provider-proxy">{t('providers.proxy')}</Label>
            <Input
              id="provider-proxy"
              value={proxyUrl}
              onChange={(event) => setProxyUrl(event.target.value)}
              placeholder="http://127.0.0.1:7890"
              className={!proxyUrlValid ? 'border-destructive' : undefined}
              disabled={busy}
            />
            <p className="text-[11px] leading-4 text-muted">{t('setup.apiKey.proxyHint')}</p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
            <Label htmlFor="provider-enabled">{t('providers.enabled')}</Label>
            <Switch
              id="provider-enabled"
              checked={enabled}
              onCheckedChange={setEnabled}
              disabled={busy}
            />
          </div>

          {testResult ? (
            <div
              className={`rounded-md border p-2.5 text-xs ${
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
                    {testResult.models && testResult.models.length > 0 ? (
                      <div className="mt-1 max-h-24 overflow-y-auto font-mono text-[10px] leading-4 text-muted">
                        {testResult.models.slice(0, 30).map((model) => (
                          <div key={model.id} className="truncate">
                            {model.id}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  <div className="min-w-0">
                    <p className="font-medium text-destructive">{t('providers.testFailed')}</p>
                    <p className="mt-0.5 break-words text-muted">
                      {testFailureKey && testFailureKey !== 'errors.generic'
                        ? t(testFailureKey)
                        : testFailure?.message ?? t('errors.generic')}
                    </p>
                    {testFailure?.details ? (
                      <p className="mt-0.5 break-words text-[11px] text-muted">
                        {testFailure.details}
                      </p>
                    ) : null}
                    {testFailure &&
                    (testFailure.providerCode || testFailure.providerStatus !== null) ? (
                      <p className="mt-0.5 font-mono text-[10px] text-muted">
                        {[
                          testFailure.providerCode,
                          testFailure.providerStatus !== null
                            ? String(testFailure.providerStatus)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {formError ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
              {formError}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void runTest()}
            disabled={busy || !baseUrlValid || !proxyUrlValid || !headersValid}
          >
            {testing ? <Loader2 className="animate-spin" /> : null}
            {testing ? t('providers.testing') : t('providers.test')}
          </Button>
          <Button type="submit" form="provider-form" disabled={!canSubmit}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
