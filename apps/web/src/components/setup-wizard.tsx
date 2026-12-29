'use client';

import * as React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  FolderPlus,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  Button,
  Input,
  Label,
  Select,
  Switch,
  Separator,
} from '@rumecode/ui';
import {
  LIMITS,
  LOCALE_LABELS,
  LOCALES,
  PROVIDER_PRESETS,
  getProviderPreset,
  type Locale,
  type ProviderAdapterKind,
  type ProviderModelInfo,
  type ProviderPresetId,
  type ThemePreference,
} from '@rumecode/shared';
import { createTranslator, type MessageKey } from '@rumecode/i18n';
import { api, ApiClientError, type ProviderTestResponse } from '@/lib/api';
import { errorTranslationKey } from '@/lib/error-keys';
import { applyThemePreference } from '@/lib/theme';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';

type StepKey =
  | 'language'
  | 'admin'
  | 'theme'
  | 'provider'
  | 'apiKey'
  | 'model'
  | 'test'
  | 'workspace'
  | 'done';

const STEP_LABELS: Record<StepKey, MessageKey> = {
  language: 'setup.step.language',
  admin: 'setup.step.admin',
  theme: 'setup.step.theme',
  provider: 'setup.step.provider',
  apiKey: 'setup.step.apiKey',
  model: 'setup.step.model',
  test: 'setup.step.test',
  workspace: 'setup.step.workspace',
  done: 'setup.step.done',
};

const LANGUAGE_DESCRIPTIONS: Record<Locale, string> = {
  en: 'Show the interface in English.',
  ja: '管理画面を日本語で表示します。',
  'zh-CN': '以简体中文显示界面。',
  ko: '인터페이스를 한국어로 표시합니다.',
};

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function parseNumber(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function SetupWizard({
  initialLanguage,
  initialTheme,
  onComplete,
}: {
  initialLanguage: Locale;
  initialTheme: ThemePreference;
  onComplete: (language: Locale, theme: ThemePreference) => void;
}) {
  const { toast } = useToast();
  const [language, setLanguage] = React.useState<Locale>(initialLanguage);
  const [theme, setTheme] = React.useState<ThemePreference>(initialTheme);
  const t = React.useMemo(() => createTranslator(language), [language]);

  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [passwordConfirm, setPasswordConfirm] = React.useState('');
  const [workspaceName, setWorkspaceName] = React.useState('Workspace');
  const [aiLanguage, setAiLanguage] = React.useState<'auto' | Locale>('auto');

  const [providerSkipped, setProviderSkipped] = React.useState(false);
  const [presetId, setPresetId] = React.useState<ProviderPresetId>('deepseek');
  const [adapter, setAdapter] = React.useState<ProviderAdapterKind>('openai');
  const [providerName, setProviderName] = React.useState('DeepSeek');
  const [baseUrl, setBaseUrl] = React.useState(getProviderPreset('deepseek').baseUrl);
  const [apiKey, setApiKey] = React.useState('');
  const [proxyUrl, setProxyUrl] = React.useState('');

  const [modelId, setModelId] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [contextWindow, setContextWindow] = React.useState(String(LIMITS.defaultContextWindow));
  const [maxOutputTokens, setMaxOutputTokens] = React.useState(String(LIMITS.defaultMaxOutputTokens));
  const [toolCalling, setToolCalling] = React.useState(true);
  const [vision, setVision] = React.useState(false);
  const [reasoningEffort, setReasoningEffort] = React.useState('');
  const [inputPrice, setInputPrice] = React.useState('0');
  const [outputPrice, setOutputPrice] = React.useState('0');

  const [discoveredModels, setDiscoveredModels] = React.useState<ProviderModelInfo[]>([]);
  const [testResult, setTestResult] = React.useState<ProviderTestResponse | null>(null);
  const [testing, setTesting] = React.useState(false);
  const [testPassed, setTestPassed] = React.useState(false);
  const [stepKey, setStepKey] = React.useState<StepKey>('language');
  const [validationError, setValidationError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [setupComplete, setSetupComplete] = React.useState(false);
  const [projectName, setProjectName] = React.useState('');
  const [projectError, setProjectError] = React.useState<string | null>(null);
  const [creatingProject, setCreatingProject] = React.useState(false);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const setSidebarView = useUiStore((state) => state.setSidebarView);

  const selectedPreset = getProviderPreset(presetId);
  const steps = React.useMemo<StepKey[]>(() => {
    const base: StepKey[] = ['language', 'admin', 'theme', 'provider'];
    if (!providerSkipped) base.push('apiKey', 'model', 'test');
    base.push('workspace', 'done');
    return base;
  }, [providerSkipped]);
  const currentIndex = Math.max(0, steps.indexOf(stepKey));

  React.useEffect(() => {
    applyThemePreference(theme);
  }, [theme]);

  const choosePreset = (nextId: ProviderPresetId) => {
    const preset = getProviderPreset(nextId);
    setPresetId(nextId);
    setAdapter(preset.adapter);
    setProviderName(preset.label);
    setBaseUrl(preset.baseUrl);
    setProviderSkipped(false);
    setTestPassed(false);
    setTestResult(null);
    setDiscoveredModels([]);
  };

  const goTo = (key: StepKey) => {
    setValidationError(null);
    setStepKey(key);
  };

  const validateCurrent = (): boolean => {
    if (stepKey === 'admin') {
      if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(username.trim())) {
        setValidationError(t('setup.admin.usernameHint'));
        return false;
      }
      if (password.length < 10) {
        setValidationError(t('setup.admin.passwordHint'));
        return false;
      }
      if (password !== passwordConfirm) {
        setValidationError(t('setup.admin.passwordMismatch'));
        return false;
      }
    }
    if (stepKey === 'apiKey') {
      if (!providerName.trim() || !isHttpUrl(baseUrl.trim())) {
        setValidationError(t('setup.requiredProviderFields'));
        return false;
      }
      if (proxyUrl.trim() && !isHttpUrl(proxyUrl.trim())) {
        setValidationError(t('setup.apiKey.proxyHint'));
        return false;
      }
    }
    if (stepKey === 'model') {
      if (!modelId.trim() || !displayName.trim()) {
        setValidationError(t('setup.requiredModel'));
        return false;
      }
      const context = parseNumber(contextWindow, 0);
      const output = parseNumber(maxOutputTokens, 0);
      if (!Number.isInteger(context) || context < 1024 || context > LIMITS.maxContextWindow) {
        setValidationError(t('setup.requiredModel'));
        return false;
      }
      if (!Number.isInteger(output) || output < 1 || output > context) {
        setValidationError(t('setup.requiredModel'));
        return false;
      }
    }
    if (stepKey === 'test') {
      if (!providerSkipped && !testPassed) {
        setValidationError(t('setup.testRequired'));
        return false;
      }
    }
    if (stepKey === 'workspace') {
      if (!workspaceName.trim()) {
        setValidationError(t('setup.workspace.name'));
        return false;
      }
    }
    return true;
  };

  const goNext = () => {
    if (!validateCurrent()) return;
    if (stepKey === 'provider' && providerSkipped) {
      goTo('workspace');
      return;
    }
    const next = steps[currentIndex + 1];
    if (next) goTo(next);
  };

  const goBack = () => {
    if (setupComplete) return;
    if (stepKey === 'workspace') {
      if (providerSkipped) goTo('provider');
      else goTo('test');
      return;
    }
    if (stepKey === 'provider') {
      if (providerSkipped) setProviderSkipped(false);
      goTo('theme');
      return;
    }
    const previous = steps[currentIndex - 1];
    if (previous) goTo(previous);
  };

  const draftProviderPayload = () => ({
    name: providerName.trim() || selectedPreset.label,
    preset: presetId,
    adapter: presetId === 'custom' ? adapter : selectedPreset.adapter,
    baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    apiKey,
    customHeaders: {},
    proxyUrl: proxyUrl.trim() || null,
    enabled: true,
  });

  const runConnectionTest = async () => {
    if (!providerName.trim() || !isHttpUrl(baseUrl.trim())) {
      setValidationError(t('setup.requiredProviderFields'));
      return;
    }
    setTesting(true);
    setValidationError(null);
    try {
      const result = await api.setupProviderTest(draftProviderPayload());
      setTestResult(result);
      if (result.ok) {
        setTestPassed(true);
        setDiscoveredModels((current) => (result.models?.length ? result.models : current));
      } else {
        setTestPassed(false);
      }
    } catch (error) {
      setTestPassed(false);
      setTestResult({
        ok: false,
        error: {
          code: error instanceof ApiClientError ? error.code : 'PROVIDER_ERROR',
          message: error instanceof Error ? error.message : 'Connection test failed',
          details: null,
          providerCode: null,
          providerStatus: null,
          retryable: false,
        },
      });
    } finally {
      setTesting(false);
    }
  };

  const applyDiscoveredModel = (model: ProviderModelInfo) => {
    const context = model.contextWindow ?? LIMITS.defaultContextWindow;
    const output = Math.min(model.maxOutputTokens ?? LIMITS.defaultMaxOutputTokens, context);
    setModelId(model.id);
    setDisplayName(model.displayName || model.id);
    setContextWindow(String(context));
    setMaxOutputTokens(String(output));
    setToolCalling(model.supportsTools ?? true);
    setVision(model.inputModalities?.includes('image') ?? false);
    setInputPrice(String(model.inputPricePerMillion ?? 0));
    setOutputPrice(String(model.outputPricePerMillion ?? 0));
    setValidationError(null);
  };

  const completeSetup = async () => {
    if (!validateCurrent()) return;
    setSubmitting(true);
    setValidationError(null);
    try {
      const payload: Record<string, unknown> = {
        language,
        adminUsername: username.trim(),
        adminPassword: password,
        theme,
        workspaceName: workspaceName.trim(),
        aiLanguage,
      };
      if (!providerSkipped) {
        payload.provider = draftProviderPayload();
        payload.model = {
          modelId: modelId.trim(),
          displayName: displayName.trim(),
          contextWindow: parseNumber(contextWindow, LIMITS.defaultContextWindow),
          maxOutputTokens: parseNumber(maxOutputTokens, LIMITS.defaultMaxOutputTokens),
          toolCalling,
          vision,
          reasoningEffort: reasoningEffort || null,
          inputPricePerMillion: Math.max(0, parseNumber(inputPrice, 0)),
          outputPricePerMillion: Math.max(0, parseNumber(outputPrice, 0)),
        };
      }
      await api.setup(payload);
      try {
        await api.login(username.trim(), password);
      } catch {
        // The user can still sign in manually on the login screen.
      }
      setSetupComplete(true);
      toast({ title: t('setup.done.title'), variant: 'success' });
    } catch (error) {
      const message =
        error instanceof ApiClientError && error.code === 'SETUP_ALREADY_COMPLETE'
          ? t('errors.setupComplete')
          : error instanceof Error
            ? error.message
            : t('errors.generic');
      setValidationError(message);
      toast({ title: t('setup.test.failure'), description: message, variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const createFirstProject = async () => {
    const name = projectName.trim();
    if (!name || creatingProject) return;
    setCreatingProject(true);
    setProjectError(null);
    try {
      const result = await api.createProject({ name });
      setActiveProjectId(result.project.id);
      setSidebarView('files');
      toast({
        title: t('project.created'),
        description: result.project.name,
        variant: 'success',
      });
      onComplete(language, theme);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        setProjectError(t('setup.firstProject.loginRequired'));
      } else {
        setProjectError(error instanceof Error ? error.message : t('errors.generic'));
      }
    } finally {
      setCreatingProject(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md bg-accent text-white">
              <Sparkles className="size-4" />
            </div>
            <div>
              <p className="text-sm font-semibold tracking-tight text-foreground">RumeCode</p>
              <p className="text-[11px] text-muted">{t('app.tagline')}</p>
            </div>
          </div>
          <span className="text-[11px] text-muted">
            {t('setup.progress', { current: currentIndex + 1, total: steps.length })}
          </span>
        </div>

        <div className="rounded-lg border border-border bg-surface">
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-4 py-2.5">
            {steps.map((key, index) => {
              const active = key === stepKey;
              const complete = index < currentIndex;
              return (
                <React.Fragment key={key}>
                  <div
                    className={`flex items-center gap-1.5 whitespace-nowrap text-[11px] ${
                      active ? 'text-foreground' : complete ? 'text-muted' : 'text-muted/60'
                    }`}
                  >
                    <span
                      className={`flex size-4 items-center justify-center rounded-full border text-[9px] ${
                        active
                          ? 'border-accent bg-accent text-white'
                          : complete
                            ? 'border-success/40 bg-success/10 text-success'
                            : 'border-border'
                      }`}
                    >
                      {complete ? <Check className="size-2.5" /> : index + 1}
                    </span>
                    <span className={active ? 'font-medium' : ''}>{t(STEP_LABELS[key])}</span>
                  </div>
                  {index < steps.length - 1 ? <Separator orientation="vertical" className="mx-1 h-3" /> : null}
                </React.Fragment>
              );
            })}
          </div>

          <div className="p-5 sm:p-6">
            {stepKey === 'language' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.language.title')}</h1>
                <p className="text-sm text-muted">{t('setup.language.description')}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {LOCALES.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setLanguage(code)}
                      aria-pressed={language === code}
                      className={`rounded-md border px-4 py-3 text-left transition-colors ${
                        language === code
                          ? 'border-accent bg-accent/10 text-foreground'
                          : 'border-border bg-background text-muted hover:bg-hover hover:text-foreground'
                      }`}
                    >
                      <p className="text-sm font-medium">{LOCALE_LABELS[code]}</p>
                      <p className="mt-1 text-xs text-muted">
                        {LANGUAGE_DESCRIPTIONS[code]}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {stepKey === 'admin' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.admin.title')}</h1>
                <p className="text-sm text-muted">{t('setup.admin.description')}</p>
                <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-username">{t('setup.admin.username')}</Label>
                    <Input
                      id="setup-username"
                      value={username}
                      autoComplete="username"
                      onChange={(event) => {
                        setUsername(event.target.value);
                        setValidationError(null);
                      }}
                    />
                    <p className="text-[11px] text-muted">{t('setup.admin.usernameHint')}</p>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="setup-password">{t('setup.admin.password')}</Label>
                      <Input
                        id="setup-password"
                        type="password"
                        value={password}
                        autoComplete="new-password"
                        onChange={(event) => {
                          setPassword(event.target.value);
                          setValidationError(null);
                        }}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="setup-password-confirm">{t('setup.admin.password')}</Label>
                      <Input
                        id="setup-password-confirm"
                        type="password"
                        value={passwordConfirm}
                        autoComplete="new-password"
                        onChange={(event) => {
                          setPasswordConfirm(event.target.value);
                          setValidationError(null);
                        }}
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-muted">{t('setup.admin.passwordHint')}</p>
                </div>
              </section>
            ) : null}

            {stepKey === 'theme' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.theme.title')}</h1>
                <p className="text-sm text-muted">{t('setup.theme.description')}</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      ['dark', t('setup.theme.dark')],
                      ['light', t('setup.theme.light')],
                      ['system', t('setup.theme.system')],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTheme(value)}
                      className={`rounded-md border p-3 text-left transition-colors ${
                        theme === value
                          ? 'border-accent bg-accent/10'
                          : 'border-border bg-background hover:bg-hover'
                      }`}
                    >
                      <div className="mb-3 flex h-14 overflow-hidden rounded border border-border">
                        <div
                          className={`w-1/3 ${
                            value === 'light' ? 'bg-[#F4F4F5]' : 'bg-[#121214]'
                          }`}
                        />
                        <div
                          className={`flex-1 ${
                            value === 'light' ? 'bg-white' : 'bg-[#18181B]'
                          }`}
                        >
                          <div className="m-2 h-2 w-2/3 rounded-sm bg-accent/70" />
                          <div className="mx-2 h-1.5 w-1/2 rounded-sm bg-border" />
                        </div>
                      </div>
                      <p className="text-sm font-medium text-foreground">{label}</p>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {stepKey === 'provider' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.provider.title')}</h1>
                <p className="text-sm text-muted">{t('setup.provider.description')}</p>
                <div className="grid gap-1.5">
                  <Label htmlFor="setup-provider-preset">{t('setup.provider.choose')}</Label>
                  <Select
                    id="setup-provider-preset"
                    value={presetId}
                    disabled={providerSkipped}
                    onChange={(event) => choosePreset(event.target.value as ProviderPresetId)}
                  >
                    <optgroup label="Priority">
                      {PROVIDER_PRESETS.filter((preset) => preset.priority === 'primary').map(
                        (preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ),
                      )}
                    </optgroup>
                    <optgroup label="Additional">
                      {PROVIDER_PRESETS.filter((preset) => preset.priority === 'additional').map(
                        (preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ),
                      )}
                    </optgroup>
                    <optgroup label="Custom">
                      {PROVIDER_PRESETS.filter((preset) => preset.priority === 'custom').map(
                        (preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ),
                      )}
                    </optgroup>
                  </Select>
                </div>
                {!providerSkipped ? (
                  <div className="rounded-md border border-border bg-background p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-foreground">{selectedPreset.label}</p>
                        <p className="mt-1 text-xs text-muted">
                          {selectedPreset.note ??
                            t('providers.presetHint')}
                        </p>
                      </div>
                      {selectedPreset.docsUrl ? (
                        <a
                          href={selectedPreset.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 text-xs text-accent hover:underline"
                        >
                          {t('providers.docs')}
                          <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted">
                    {t('setup.skipProviderHint')}
                  </div>
                )}
                <Button
                  type="button"
                  variant={providerSkipped ? 'default' : 'outline'}
                  onClick={() => {
                    setProviderSkipped((current) => !current);
                    setTestPassed(false);
                    setTestResult(null);
                  }}
                >
                  {providerSkipped ? t('setup.provider.choose') : t('setup.skipProvider')}
                </Button>
              </section>
            ) : null}

            {stepKey === 'apiKey' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.apiKey.title')}</h1>
                <p className="text-sm text-muted">{t('setup.apiKey.description')}</p>
                <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-provider-name">{t('providers.name')}</Label>
                    <Input
                      id="setup-provider-name"
                      value={providerName}
                      onChange={(event) => setProviderName(event.target.value)}
                    />
                  </div>
                  {presetId === 'custom' ? (
                    <div className="grid gap-1.5">
                      <Label htmlFor="setup-adapter">{t('providers.adapter')}</Label>
                      <Select
                        id="setup-adapter"
                        value={adapter}
                        onChange={(event) => setAdapter(event.target.value as ProviderAdapterKind)}
                      >
                        <option value="openai">OpenAI Compatible</option>
                        <option value="anthropic">Anthropic Messages</option>
                        <option value="gemini">Gemini generateContent</option>
                      </Select>
                    </div>
                  ) : null}
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-base-url">{t('setup.apiKey.baseUrl')}</Label>
                    <Input
                      id="setup-base-url"
                      value={baseUrl}
                      placeholder="https://api.example.com/v1"
                      onChange={(event) => {
                        setBaseUrl(event.target.value);
                        setTestPassed(false);
                        setTestResult(null);
                      }}
                    />
                    <p className="text-[11px] text-muted">{t('setup.apiKey.baseUrlHint')}</p>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-api-key">{t('setup.apiKey.label')}</Label>
                    <Input
                      id="setup-api-key"
                      type="password"
                      autoComplete="off"
                      value={apiKey}
                      placeholder={t('setup.apiKey.placeholder')}
                      onChange={(event) => {
                        setApiKey(event.target.value);
                        setTestPassed(false);
                      }}
                    />
                    {!selectedPreset.requiresApiKey ? (
                      <p className="text-[11px] text-muted">{t('setup.apiKey.localNoKey')}</p>
                    ) : null}
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-proxy">{t('setup.apiKey.proxy')}</Label>
                    <Input
                      id="setup-proxy"
                      value={proxyUrl}
                      placeholder="http://proxy:8080"
                      onChange={(event) => {
                        setProxyUrl(event.target.value);
                        setTestPassed(false);
                        setTestResult(null);
                      }}
                    />
                    <p className="text-[11px] text-muted">{t('setup.apiKey.proxyHint')}</p>
                  </div>
                </div>
              </section>
            ) : null}

            {stepKey === 'model' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.model.title')}</h1>
                <p className="text-sm text-muted">{t('setup.model.description')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" onClick={() => void runConnectionTest()} disabled={testing}>
                    {testing ? <Loader2 className="animate-spin" /> : null}
                    {testing ? t('setup.model.fetching') : t('setup.model.fetch')}
                  </Button>
                  {testResult?.ok ? (
                    <span className="text-xs text-success">
                      {t('setup.test.success', { count: testResult.models?.length ?? 0 })}
                    </span>
                  ) : null}
                </div>
                {discoveredModels.length > 0 ? (
                  <div className="max-h-44 overflow-y-auto rounded-md border border-border bg-background">
                    {discoveredModels.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => applyDiscoveredModel(model)}
                        className={`flex w-full items-center justify-between gap-3 border-b border-border px-3 py-2 text-left text-xs last:border-b-0 hover:bg-hover ${
                          modelId === model.id ? 'bg-accent/10' : ''
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {model.displayName || model.id}
                          </span>
                          <span className="block truncate font-mono text-[10px] text-muted">
                            {model.id}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-muted">
                          {model.contextWindow
                            ? `${Math.round(model.contextWindow / 1000)}k ctx`
                            : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-model-id">{t('setup.model.modelId')}</Label>
                    <Input
                      id="setup-model-id"
                      value={modelId}
                      className="font-mono"
                      onChange={(event) => setModelId(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-display-name">{t('setup.model.displayName')}</Label>
                    <Input
                      id="setup-display-name"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="setup-context">{t('setup.model.contextWindow')}</Label>
                      <Input
                        id="setup-context"
                        type="number"
                        value={contextWindow}
                        onChange={(event) => setContextWindow(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="setup-max-output">{t('setup.model.maxOutput')}</Label>
                      <Input
                        id="setup-max-output"
                        type="number"
                        value={maxOutputTokens}
                        onChange={(event) => setMaxOutputTokens(event.target.value)}
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 rounded-md border border-border bg-background p-3 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-foreground">{t('setup.model.tools')}</p>
                        <p className="text-[11px] text-muted">{t('models.toolCalling')}</p>
                      </div>
                      <Switch checked={toolCalling} onCheckedChange={setToolCalling} />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-foreground">{t('setup.model.vision')}</p>
                        <p className="text-[11px] text-muted">{t('models.vision')}</p>
                      </div>
                      <Switch checked={vision} onCheckedChange={setVision} />
                    </div>
                  </div>
                </div>
              </section>
            ) : null}

            {stepKey === 'test' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.test.title')}</h1>
                <p className="text-sm text-muted">{t('setup.test.description')}</p>
                <div className="rounded-md border border-border bg-background p-3 text-xs">
                  <p className="text-muted">{t('providers.baseUrl')}</p>
                  <p className="mt-1 break-all font-mono text-foreground">{baseUrl}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" onClick={() => void runConnectionTest()} disabled={testing}>
                    {testing ? <Loader2 className="animate-spin" /> : null}
                    {testing ? t('setup.test.testing') : t('setup.test.run')}
                  </Button>
                  {testResult?.ok ? (
                    <div className="flex items-center gap-2 text-xs text-success">
                      <CheckCircle2 className="size-4" />
                      {testResult.models?.length
                        ? t('setup.test.success', { count: testResult.models.length })
                        : t('setup.test.noModels')}
                    </div>
                  ) : null}
                </div>
                {testResult && !testResult.ok && testResult.error ? (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
                    <p className="font-medium text-destructive">{t('setup.test.failure')}</p>
                    {(() => {
                      const key = errorTranslationKey(testResult.error.code) as MessageKey;
                      return (
                        <p className="mt-1 break-words text-foreground">
                          {key !== 'errors.generic' ? t(key) : testResult.error.message}
                        </p>
                      );
                    })()}
                    {testResult.error.details ? (
                      <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-muted">
                        {testResult.error.details}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}

            {stepKey === 'workspace' ? (
              <section className="space-y-4">
                <h1 className="text-lg font-semibold tracking-tight">{t('setup.workspace.title')}</h1>
                <p className="text-sm text-muted">{t('setup.workspace.description')}</p>
                <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-workspace-name">{t('setup.workspace.name')}</Label>
                    <Input
                      id="setup-workspace-name"
                      value={workspaceName}
                      onChange={(event) => setWorkspaceName(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="setup-ai-language">{t('setup.workspace.aiLanguage')}</Label>
                    <Select
                      id="setup-ai-language"
                      value={aiLanguage}
                      onChange={(event) => setAiLanguage(event.target.value as 'auto' | Locale)}
                    >
                      <option value="auto">{t('setup.workspace.aiLanguageAuto')}</option>
                      {LOCALES.map((code) => (
                        <option key={code} value={code}>
                          {LOCALE_LABELS[code]}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </section>
            ) : null}

            {stepKey === 'done' ? (
              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="flex size-9 items-center justify-center rounded-md bg-success/10 text-success">
                    {setupComplete ? <CheckCircle2 className="size-5" /> : <Sparkles className="size-5" />}
                  </div>
                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">
                      {setupComplete ? t('setup.done.title') : t('setup.step.done')}
                    </h1>
                    <p className="mt-1 text-sm text-muted">
                      {setupComplete ? t('setup.done.description') : t('setup.subtitle')}
                    </p>
                  </div>
                </div>
                <div className="grid gap-2 rounded-md border border-border bg-background p-3 text-xs">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted">{t('setup.admin.username')}</span>
                    <span className="font-medium text-foreground">{username}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted">{t('common.language')}</span>
                    <span className="font-medium text-foreground">{LOCALE_LABELS[language]}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted">{t('common.theme')}</span>
                    <span className="font-medium text-foreground">{t(`setup.theme.${theme}` as MessageKey)}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted">{t('setup.step.provider')}</span>
                    <span className="max-w-[60%] break-words text-right font-medium text-foreground">
                      {providerSkipped ? t('setup.skipProvider') : providerName}
                    </span>
                  </div>
                  {!providerSkipped ? (
                    <div className="flex justify-between gap-3">
                      <span className="text-muted">{t('setup.step.model')}</span>
                      <span className="max-w-[60%] break-words text-right font-mono text-[11px] text-foreground">
                        {modelId}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3">
                    <span className="text-muted">{t('setup.workspace.name')}</span>
                    <span className="font-medium text-foreground">{workspaceName}</span>
                  </div>
                </div>
                {!setupComplete ? (
                  <Button type="button" onClick={() => void completeSetup()} disabled={submitting}>
                    {submitting ? <Loader2 className="animate-spin" /> : <Check />}
                    {submitting ? t('app.saving') : t('common.finish')}
                  </Button>
                ) : (
                  <>
                    <div className="rounded-md border border-border bg-background p-3">
                      <p className="text-xs font-medium text-foreground">
                        {t('setup.firstProject.title')}
                      </p>
                      <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                        {t('setup.firstProject.description')}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <Input
                          value={projectName}
                          onChange={(event) => {
                            setProjectName(event.target.value);
                            setProjectError(null);
                          }}
                          placeholder={t('setup.firstProject.placeholder')}
                          aria-label={t('setup.firstProject.placeholder')}
                          className="h-8 min-w-0 flex-1 text-xs"
                          maxLength={120}
                          disabled={creatingProject}
                        />
                        <Button
                          type="button"
                          onClick={() => void createFirstProject()}
                          disabled={creatingProject || !projectName.trim()}
                        >
                          {creatingProject ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <FolderPlus />
                          )}
                          {t('setup.firstProject.create')}
                        </Button>
                      </div>
                      {projectError ? (
                        <p
                          role="alert"
                          className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] text-destructive"
                        >
                          {projectError}
                        </p>
                      ) : null}
                    </div>
                    <Button type="button" variant="outline" onClick={() => onComplete(language, theme)}>
                      {t('setup.done.go')}
                      <ArrowRight />
                    </Button>
                  </>
                )}
              </section>
            ) : null}

            {validationError ? (
              <p className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {validationError}
              </p>
            ) : null}
          </div>

          {stepKey !== 'done' ? (
            <div className="flex items-center justify-between border-t border-border px-5 py-3 sm:px-6">
              <Button
                type="button"
                variant="ghost"
                onClick={goBack}
                disabled={currentIndex === 0}
              >
                <ArrowLeft />
                {t('common.back')}
              </Button>
              <Button type="button" onClick={goNext}>
                {t('common.next')}
                <ArrowRight />
              </Button>
            </div>
          ) : null}
        </div>

        <p className="mt-4 text-center text-[11px] text-muted">
          {t('providers.customNote')}
        </p>
      </div>
    </div>
  );
}
