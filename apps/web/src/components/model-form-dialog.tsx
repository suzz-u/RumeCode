'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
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
} from '@rumecode/ui';
import {
  LIMITS,
  type ModelWithProvider,
  type ProviderModelInfo,
  type ProviderSummary,
} from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { NumberField } from './number-field';
import { describeApiError } from './provider-form-dialog';
import { useToast } from './toast';

const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'max'] as const;

function ToggleRow({
  id,
  label,
  checked,
  onCheckedChange,
  disabled,
}: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
      <Label htmlFor={id}>{label}</Label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </div>
  );
}

export function ModelFormDialog({
  open,
  onOpenChange,
  model,
  providers,
  models,
  initial = null,
  initialProviderId = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  model: ModelWithProvider | null;
  providers: ProviderSummary[];
  models: ModelWithProvider[];
  initial?: ProviderModelInfo | null;
  initialProviderId?: string | null;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const providersRef = React.useRef(providers);
  providersRef.current = providers;

  const [providerId, setProviderId] = React.useState('');
  const [modelId, setModelId] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [contextWindow, setContextWindow] = React.useState<number>(LIMITS.defaultContextWindow);
  const [maxOutputTokens, setMaxOutputTokens] = React.useState<number>(LIMITS.defaultMaxOutputTokens);
  const [temperature, setTemperature] = React.useState(0.7);
  const [topP, setTopP] = React.useState(1);
  const [timeoutMs, setTimeoutMs] = React.useState(120_000);
  const [maxRetries, setMaxRetries] = React.useState(2);
  const [streaming, setStreaming] = React.useState(true);
  const [reasoningEffort, setReasoningEffort] = React.useState('');
  const [toolCalling, setToolCalling] = React.useState(true);
  const [vision, setVision] = React.useState(false);
  const [inputPrice, setInputPrice] = React.useState(0);
  const [outputPrice, setOutputPrice] = React.useState(0);
  const [fallbackModelId, setFallbackModelId] = React.useState('');
  const [isFavorite, setIsFavorite] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setFormError(null);
    setSaving(false);
    if (model) {
      setProviderId(model.providerId);
      setModelId(model.modelId);
      setDisplayName(model.displayName);
      setContextWindow(model.contextWindow);
      setMaxOutputTokens(model.maxOutputTokens);
      setTemperature(model.temperature);
      setTopP(model.topP);
      setTimeoutMs(model.timeoutMs);
      setMaxRetries(model.maxRetries);
      setStreaming(model.streaming);
      setReasoningEffort(model.reasoningEffort ?? '');
      setToolCalling(model.toolCalling);
      setVision(model.vision);
      setInputPrice(model.inputPricePerMillion);
      setOutputPrice(model.outputPricePerMillion);
      setFallbackModelId(model.fallbackModelId ?? '');
      setIsFavorite(model.isFavorite);
      return;
    }
    const context = Math.min(
      Math.max(initial?.contextWindow ?? LIMITS.defaultContextWindow, 1024),
      LIMITS.maxContextWindow,
    );
    const output = Math.min(
      Math.max(initial?.maxOutputTokens ?? LIMITS.defaultMaxOutputTokens, 1),
      context,
      LIMITS.maxOutputTokens,
    );
    setProviderId(initialProviderId ?? providersRef.current[0]?.id ?? '');
    setModelId(initial?.id ?? '');
    setDisplayName(initial?.displayName || initial?.id || '');
    setContextWindow(context);
    setMaxOutputTokens(output);
    setTemperature(0.7);
    setTopP(1);
    setTimeoutMs(120_000);
    setMaxRetries(2);
    setStreaming(true);
    setReasoningEffort(
      initial?.reasoningEfforts?.find((effort) =>
        (REASONING_EFFORTS as readonly string[]).includes(effort),
      ) ?? '',
    );
    setToolCalling(initial?.supportsTools ?? true);
    setVision(initial?.inputModalities?.includes('image') ?? false);
    setInputPrice(initial?.inputPricePerMillion ?? 0);
    setOutputPrice(initial?.outputPricePerMillion ?? 0);
    setFallbackModelId('');
    setIsFavorite(false);
  }, [open, model, initial, initialProviderId]);

  React.useEffect(() => {
    if (!open || model) return;
    if (!providerId && providers.length > 0) setProviderId(providers[0]!.id);
  }, [open, model, providerId, providers]);

  const initialProvider = initialProviderId
    ? providers.find((provider) => provider.id === initialProviderId) ?? null
    : null;
  const selectedProvider = providers.find((provider) => provider.id === providerId) ?? null;
  const fallbackCandidates = models.filter((candidate) => candidate.id !== model?.id);
  const maxOutputMax = Math.max(
    1,
    Math.min(LIMITS.maxOutputTokens, contextWindow || LIMITS.maxOutputTokens),
  );
  const busy = saving;

  const submit = async () => {
    const cleanModelId = modelId.trim();
    const cleanName = displayName.trim();
    if (!cleanModelId || !cleanName) {
      setFormError(t('models.required'));
      return;
    }
    if (!providerId) {
      setFormError(t('models.selectProviderFirst'));
      return;
    }
    if (maxOutputTokens > contextWindow) {
      setFormError(t('models.maxOutputExceedsContext'));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        modelId: cleanModelId,
        displayName: cleanName,
        contextWindow,
        maxOutputTokens,
        temperature,
        topP,
        timeoutMs,
        maxRetries,
        streaming,
        reasoningEffort: reasoningEffort ? reasoningEffort : null,
        toolCalling,
        vision,
        inputPricePerMillion: Math.max(0, inputPrice),
        outputPricePerMillion: Math.max(0, outputPrice),
        fallbackModelId: fallbackModelId || null,
        isFavorite,
      };
      if (model) {
        await api.updateModel(model.id, payload);
      } else {
        await api.createModel({ providerId, ...payload });
      }
      await queryClient.invalidateQueries({ queryKey: ['models'] });
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast({ title: t('models.saved'), description: cleanName, variant: 'success' });
      onOpenChange(false);
    } catch (error) {
      const message = describeApiError(error, t);
      setFormError(message);
      toast({ title: t('errors.generic'), description: message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const description = model
    ? t('models.edit')
    : initial
      ? t('models.fetchedFrom', {
          provider:
            initialProvider?.name ?? selectedProvider?.name ?? '',
        })
      : t('models.manualEntry');

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{model ? t('models.edit') : t('models.add')}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <form
          id="model-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="grid gap-3"
        >
          {providers.length === 0 ? (
            <p className="rounded-md border border-warning/30 bg-warning/5 px-2.5 py-2 text-xs text-warning">
              {t('models.selectProviderFirst')}
            </p>
          ) : null}

          <div className="grid gap-1.5">
            <Label htmlFor="model-provider">{t('models.provider')}</Label>
            <Select
              id="model-provider"
              value={providerId}
              onChange={(event) => setProviderId(event.target.value)}
              disabled={busy || Boolean(model) || providers.length === 0}
            >
              {providerId === '' ? (
                <option value="">{t('models.selectProviderFirst')}</option>
              ) : null}
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                  {provider.enabled ? '' : ` · ${t('providers.disabled')}`}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="model-model-id">{t('models.modelId')}</Label>
              <Input
                id="model-model-id"
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
                placeholder="deepseek-chat"
                maxLength={200}
                disabled={busy}
              />
              <p className="text-[11px] leading-4 text-muted">{t('models.modelIdHint')}</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="model-display-name">{t('models.displayName')}</Label>
              <Input
                id="model-display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder={t('models.displayName')}
                maxLength={200}
                disabled={busy}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              id="model-context-window"
              label={t('models.contextWindow')}
              hint={t('models.contextHint')}
              value={contextWindow}
              onChange={(next) => {
                if (next === null) return;
                setContextWindow(next);
                if (maxOutputTokens > next) {
                  setMaxOutputTokens(Math.min(next, LIMITS.maxOutputTokens));
                }
              }}
              min={1024}
              max={LIMITS.maxContextWindow}
              step={1024}
              disabled={busy}
            />
            <NumberField
              id="model-max-output"
              label={t('models.maxOutput')}
              hint={t('models.maxOutputHint')}
              value={maxOutputTokens}
              onChange={(next) => {
                if (next !== null) setMaxOutputTokens(next);
              }}
              min={1}
              max={maxOutputMax}
              step={256}
              disabled={busy}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              id="model-temperature"
              label={t('models.temperature')}
              value={temperature}
              onChange={(next) => {
                if (next !== null) setTemperature(next);
              }}
              min={0}
              max={2}
              step={0.1}
              integer={false}
              disabled={busy}
            />
            <NumberField
              id="model-top-p"
              label={t('models.topP')}
              value={topP}
              onChange={(next) => {
                if (next !== null) setTopP(next);
              }}
              min={0}
              max={1}
              step={0.05}
              integer={false}
              disabled={busy}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              id="model-timeout"
              label={t('models.timeout')}
              value={timeoutMs}
              onChange={(next) => {
                if (next !== null) setTimeoutMs(next);
              }}
              min={5000}
              max={LIMITS.maxTimeoutMs}
              step={1000}
              disabled={busy}
            />
            <NumberField
              id="model-max-retries"
              label={t('models.maxRetries')}
              value={maxRetries}
              onChange={(next) => {
                if (next !== null) setMaxRetries(next);
              }}
              min={0}
              max={LIMITS.maxRetries}
              step={1}
              disabled={busy}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              id="model-input-price"
              label={t('models.inputPrice')}
              value={inputPrice}
              onChange={(next) => {
                if (next !== null) setInputPrice(next);
              }}
              min={0}
              max={1_000_000}
              step={0.01}
              integer={false}
              disabled={busy}
            />
            <NumberField
              id="model-output-price"
              label={t('models.outputPrice')}
              value={outputPrice}
              onChange={(next) => {
                if (next !== null) setOutputPrice(next);
              }}
              min={0}
              max={1_000_000}
              step={0.01}
              integer={false}
              disabled={busy}
            />
          </div>
          <p className="-mt-1.5 text-[11px] leading-4 text-muted">{t('models.pricingHint')}</p>

          <div className="grid gap-1.5">
            <Label htmlFor="model-reasoning">{t('models.reasoningEffort')}</Label>
            <Select
              id="model-reasoning"
              value={reasoningEffort}
              onChange={(event) => setReasoningEffort(event.target.value)}
              disabled={busy}
            >
              <option value="">{t('models.reasoningNone')}</option>
              {REASONING_EFFORTS.map((effort) => (
                <option key={effort} value={effort}>
                  {effort}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="model-fallback">{t('models.fallback')}</Label>
            <Select
              id="model-fallback"
              value={fallbackModelId}
              onChange={(event) => setFallbackModelId(event.target.value)}
              disabled={busy}
            >
              <option value="">{t('models.noFallback')}</option>
              {fallbackCandidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.displayName} · {candidate.provider.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-1.5 sm:grid-cols-2">
            <ToggleRow
              id="model-streaming"
              label={t('models.streaming')}
              checked={streaming}
              onCheckedChange={setStreaming}
              disabled={busy}
            />
            <ToggleRow
              id="model-tool-calling"
              label={t('models.toolCalling')}
              checked={toolCalling}
              onCheckedChange={setToolCalling}
              disabled={busy}
            />
            <ToggleRow
              id="model-vision"
              label={t('models.vision')}
              checked={vision}
              onCheckedChange={setVision}
              disabled={busy}
            />
            <ToggleRow
              id="model-favorite"
              label={t('models.favorite')}
              checked={isFavorite}
              onCheckedChange={setIsFavorite}
              disabled={busy}
            />
          </div>

          {formError ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
              {formError}
            </p>
          ) : null}
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="model-form"
            disabled={busy || providers.length === 0}
          >
            {saving ? <Loader2 className="animate-spin" /> : null}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
