'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Code2,
  Cpu,
  Database,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  LockKeyhole,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  Badge,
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
  AGENT_MODES,
  APP_REPOSITORY_URL,
  APP_VERSION,
  LIMITS,
  LOCALE_LABELS,
  LOCALES,
  PERMISSION_DECISIONS,
  type AgentMode,
  type Locale,
  type ModelWithProvider,
  type PermissionDecision,
  type Settings,
} from '@rumecode/shared';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';
import { api, ApiClientError, triggerBlobDownload } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/store/ui';
import { ConfirmDialog } from './confirm-dialog';
import { NumberField } from './number-field';
import { describeApiError } from './provider-form-dialog';
import { SettingsModelsSection } from './settings-models-section';
import { SettingsProvidersSection } from './settings-providers-section';
import { useToast } from './toast';
import { UpdateCheckCard } from './update-check-card';

export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'providers',
  'models',
  'agent',
  'permissions',
  'editor',
  'terminal',
  'data',
  'about',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export function isSettingsSection(value: string | undefined): value is SettingsSection {
  return (
    typeof value === 'string' &&
    (SETTINGS_SECTIONS as readonly string[]).includes(value)
  );
}

const SECTION_LABEL_KEYS: Record<SettingsSection, MessageKey> = {
  general: 'settings.section.general',
  appearance: 'settings.section.appearance',
  providers: 'settings.section.providers',
  models: 'settings.section.models',
  agent: 'settings.section.agent',
  permissions: 'settings.section.permissions',
  editor: 'settings.section.editor',
  terminal: 'settings.section.terminal',
  data: 'settings.section.data',
  about: 'settings.section.about',
};

const SECTION_ICONS: Record<SettingsSection, React.ReactNode> = {
  general: <SettingsIcon />,
  appearance: <Palette />,
  providers: <Server />,
  models: <Cpu />,
  agent: <Bot />,
  permissions: <ShieldCheck />,
  editor: <Code2 />,
  terminal: <Terminal />,
  data: <Database />,
  about: <Info />,
};

const DRAFT_SECTIONS: readonly SettingsSection[] = [
  'general',
  'appearance',
  'agent',
  'permissions',
  'editor',
  'terminal',
];

const LANGUAGE_LABELS: Record<Locale, string> = LOCALE_LABELS;

const MODE_LABEL_KEYS: Record<AgentMode, MessageKey> = {
  ask: 'modes.ask.label',
  plan: 'modes.plan.label',
  agent: 'modes.agent.label',
  auto: 'modes.auto.label',
};

const PERMISSION_LABEL_KEYS: Record<PermissionDecision, MessageKey> = {
  allow: 'settings.permissions.allow',
  approval: 'settings.permissions.approval',
  deny: 'settings.permissions.deny',
};

type PermissionField =
  | 'permissionFsRead'
  | 'permissionFsWrite'
  | 'permissionFsDelete'
  | 'permissionCommandExecute'
  | 'permissionGitWrite'
  | 'permissionTaskWrite'
  | 'permissionNetwork'
  | 'permissionCheckpointRestore';

const PERMISSION_ROWS: Array<{ field: PermissionField; labelKey: MessageKey }> = [
  { field: 'permissionFsRead', labelKey: 'settings.permissions.read' },
  { field: 'permissionFsWrite', labelKey: 'settings.permissions.write' },
  { field: 'permissionFsDelete', labelKey: 'settings.permissions.delete' },
  { field: 'permissionCommandExecute', labelKey: 'settings.permissions.command' },
  { field: 'permissionGitWrite', labelKey: 'settings.permissions.git' },
  { field: 'permissionTaskWrite', labelKey: 'settings.permissions.task' },
  { field: 'permissionNetwork', labelKey: 'settings.permissions.network' },
  { field: 'permissionCheckpointRestore', labelKey: 'settings.permissions.restore' },
];

const SETTINGS_KEYS: Array<keyof Settings> = [
  'workspaceName',
  'language',
  'theme',
  'accentColor',
  'timezone',
  'dateFormat',
  'startupScreen',
  'autoSave',
  'autoSaveDelayMs',
  'fontFamily',
  'fontSize',
  'animations',
  'density',
  'aiLanguage',
  'defaultMode',
  'defaultModelId',
  'defaultFallbackModelId',
  'maxSteps',
  'maxRuntimeMs',
  'maxTokenBudget',
  'maxCostUsd',
  'monthlyCostBudgetUsd',
  'maxConsecutiveErrors',
  'loopDetectionThreshold',
  'autoSummarize',
  'autoRetry',
  'permissionFsRead',
  'permissionFsWrite',
  'permissionFsDelete',
  'permissionCommandExecute',
  'permissionGitWrite',
  'permissionTaskWrite',
  'permissionNetwork',
  'permissionCheckpointRestore',
  'editorFontSize',
  'editorTabSize',
  'editorWordWrap',
  'editorMinimap',
  'terminalFontSize',
  'terminalShell',
  'terminalScrollback',
];

type UpdateSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
type FieldErrors = Partial<Record<keyof Settings, MessageKey>>;

function isValidTimeZone(value: string): boolean {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function buildSettingsPatch(base: Settings, draft: Settings): Partial<Settings> {
  const patch: Record<string, unknown> = {};
  for (const key of SETTINGS_KEYS) {
    if (!Object.is(base[key], draft[key])) patch[key] = draft[key];
  }
  return patch as Partial<Settings>;
}

function validateSettings(draft: Settings): FieldErrors {
  const errors: FieldErrors = {};
  if (!draft.workspaceName.trim() || draft.workspaceName.trim().length > 80) {
    errors.workspaceName = 'errors.validation';
  }
  if (!isValidTimeZone(draft.timezone)) {
    errors.timezone = 'settings.timezoneInvalid';
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(draft.accentColor)) {
    errors.accentColor = 'errors.validation';
  }
  if (
    draft.terminalShell.length > 64 ||
    !/^\/[a-zA-Z0-9_./-]+$/.test(draft.terminalShell)
  ) {
    errors.terminalShell = 'errors.validation';
  }
  const ranges: Array<[keyof Settings, number, number]> = [
    ['maxSteps', 1, LIMITS.maxSteps],
    ['maxRuntimeMs', 10_000, LIMITS.maxRuntimeMs],
    ['maxConsecutiveErrors', 1, LIMITS.maxConsecutiveErrors],
    ['loopDetectionThreshold', 2, 10],
    ['fontSize', 11, 20],
    ['editorFontSize', 10, 24],
    ['editorTabSize', 1, 8],
    ['terminalFontSize', 10, 24],
    ['terminalScrollback', 500, 50_000],
  ];
  for (const [key, min, max] of ranges) {
    const value = draft[key] as number;
    if (!Number.isFinite(value) || value < min || value > max) {
      errors[key] = 'errors.validation';
    }
  }
  if (
    draft.maxTokenBudget !== null &&
    (!Number.isFinite(draft.maxTokenBudget) ||
      draft.maxTokenBudget < 1000 ||
      draft.maxTokenBudget > 100_000_000)
  ) {
    errors.maxTokenBudget = 'errors.validation';
  }
  if (
    draft.maxCostUsd !== null &&
    (!Number.isFinite(draft.maxCostUsd) ||
      draft.maxCostUsd < 0 ||
      draft.maxCostUsd > 1_000_000)
  ) {
    errors.maxCostUsd = 'errors.validation';
  }
  if (
    draft.monthlyCostBudgetUsd !== null &&
    (!Number.isFinite(draft.monthlyCostBudgetUsd) ||
      draft.monthlyCostBudgetUsd < 0 ||
      draft.monthlyCostBudgetUsd > 1_000_000)
  ) {
    errors.monthlyCostBudgetUsd = 'errors.validation';
  }
  return errors;
}

function SectionHeading({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-4">
      <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
      {description ? (
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted">{description}</p>
      ) : null}
    </div>
  );
}

function FieldError({ errorKey }: { errorKey: MessageKey }) {
  const { t } = useAppSettings();
  return <p className="text-[11px] text-destructive">{t(errorKey)}</p>;
}

function ToggleRow({
  id,
  label,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
      <Label htmlFor={id}>{label}</Label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function GeneralSection({
  draft,
  update,
  errors,
}: {
  draft: Settings;
  update: UpdateSetting;
  errors: FieldErrors;
}) {
  const { t } = useAppSettings();
  return (
    <div>
      <SectionHeading
        title={t('settings.section.general')}
        description={t('settings.subtitle')}
      />
      <div className="space-y-3.5">
        <div className="grid gap-1.5">
          <Label htmlFor="settings-workspace-name">{t('setup.workspace.name')}</Label>
          <Input
            id="settings-workspace-name"
            value={draft.workspaceName}
            onChange={(event) => update('workspaceName', event.target.value)}
            maxLength={80}
          />
          {errors.workspaceName ? <FieldError errorKey={errors.workspaceName} /> : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="settings-language">{t('settings.general.language')}</Label>
            <Select
              id="settings-language"
              value={draft.language}
              onChange={(event) => update('language', event.target.value as Locale)}
            >
              {LOCALES.map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="settings-ai-language">
              {t('settings.general.aiLanguage')}
            </Label>
            <Select
              id="settings-ai-language"
              value={draft.aiLanguage}
              onChange={(event) =>
                update('aiLanguage', event.target.value as Settings['aiLanguage'])
              }
            >
              <option value="auto">{t('setup.workspace.aiLanguageAuto')}</option>
              {LOCALES.map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="settings-timezone">{t('settings.general.timezone')}</Label>
          <Input
            id="settings-timezone"
            value={draft.timezone}
            onChange={(event) => update('timezone', event.target.value)}
            placeholder="UTC"
            maxLength={100}
            className={errors.timezone ? 'border-destructive' : undefined}
          />
          {errors.timezone ? <FieldError errorKey={errors.timezone} /> : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="settings-date-format">{t('settings.general.dateFormat')}</Label>
            <Select
              id="settings-date-format"
              value={draft.dateFormat}
              onChange={(event) =>
                update('dateFormat', event.target.value as Settings['dateFormat'])
              }
            >
              <option value="auto">{t('settings.general.dateFormatAuto')}</option>
              <option value="iso">{t('settings.general.dateFormatIso')}</option>
              <option value="locale">{t('settings.general.dateFormatLocale')}</option>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="settings-startup">{t('settings.general.startup')}</Label>
            <Select
              id="settings-startup"
              value={draft.startupScreen}
              onChange={(event) =>
                update('startupScreen', event.target.value as Settings['startupScreen'])
              }
            >
              <option value="chat">{t('settings.general.startupChat')}</option>
              <option value="projects">{t('settings.general.startupProjects')}</option>
            </Select>
          </div>
        </div>

        <ToggleRow
          id="settings-auto-save"
          label={t('settings.general.autoSave')}
          checked={draft.autoSave}
          onCheckedChange={(checked) => update('autoSave', checked)}
        />
      </div>
    </div>
  );
}

function AccountSection({ username }: { username: string }) {
  const { t, locale, settings } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [changingPassword, setChangingPassword] = React.useState(false);
  const [revokingOthers, setRevokingOthers] = React.useState(false);
  const [revokingSessionId, setRevokingSessionId] = React.useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () => api.listAuthSessions(),
  });
  const sessions = sessionsQuery.data?.sessions ?? [];

  const describeAccountError = (error: unknown): string => {
    if (error instanceof ApiClientError && error.code === 'RATE_LIMITED') {
      return t('settings.account.rateLimited');
    }
    return describeApiError(error, t);
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError(t('settings.account.currentPasswordRequired'));
      return;
    }
    if (newPassword.length < 10) {
      setPasswordError(t('errors.passwordTooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('settings.account.passwordMismatch'));
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError(t('errors.passwordUnchanged'));
      return;
    }
    setChangingPassword(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      toast({ title: t('settings.account.passwordChanged'), variant: 'success' });
    } catch (error) {
      setPasswordError(describeAccountError(error));
    } finally {
      setChangingPassword(false);
    }
  };

  const revokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const result = await api.revokeOtherSessions();
      await queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      if (result.revoked > 0) {
        toast({
          title: t('settings.account.revokeSuccess'),
          description: t('settings.account.revokedCount', { count: result.revoked }),
          variant: 'success',
        });
      } else {
        toast({ title: t('settings.account.noOtherSessions'), variant: 'info' });
      }
    } catch (error) {
      toast({
        title: t('settings.account.revokeFailed'),
        description: describeAccountError(error),
        variant: 'error',
      });
    } finally {
      setRevokingOthers(false);
    }
  };

  const revokeSession = async (sessionId: string) => {
    setRevokingSessionId(sessionId);
    try {
      await api.revokeAuthSession(sessionId);
      await queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      toast({ title: t('settings.account.sessionSignedOut'), variant: 'success' });
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'SESSION_NOT_FOUND') {
        void queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      }
      toast({
        title: t('settings.account.sessionSignOutFailed'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setRevokingSessionId(null);
    }
  };

  return (
    <div className="mt-6 border-t border-border pt-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          {t('settings.account.title')}
        </h2>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted">
          {t('settings.account.description', { username })}
        </p>
      </div>
      <div className="space-y-3">
        <form
          onSubmit={(event) => void changePassword(event)}
          className="rounded-md border border-border bg-background p-3"
        >
          <div className="space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="account-current-password">
                {t('settings.account.currentPassword')}
              </Label>
              <Input
                id="account-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  setPasswordError(null);
                }}
                maxLength={300}
                disabled={changingPassword}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="account-new-password">
                  {t('settings.account.newPassword')}
                </Label>
                <Input
                  id="account-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setPasswordError(null);
                  }}
                  maxLength={200}
                  disabled={changingPassword}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="account-confirm-password">
                  {t('settings.account.confirmPassword')}
                </Label>
                <Input
                  id="account-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setPasswordError(null);
                  }}
                  maxLength={200}
                  disabled={changingPassword}
                />
              </div>
            </div>
            <p className="text-[11px] leading-4 text-muted">
              {t('settings.account.passwordHint')}
            </p>
            {passwordError ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] text-destructive"
              >
                {passwordError}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="outline"
                size="sm"
                className="h-7"
                disabled={changingPassword}
              >
                {changingPassword ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
                {changingPassword
                  ? t('settings.account.changingPassword')
                  : t('settings.account.changePassword')}
              </Button>
            </div>
          </div>
        </form>
        <div className="rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {t('settings.account.sessionsTitle')}
              </p>
              <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                {t('settings.account.sessionsHint')}
              </p>
            </div>
            {sessionsQuery.data ? (
              <Badge variant="neutral">
                {t('settings.account.sessionsCount', { count: sessions.length })}
              </Badge>
            ) : null}
          </div>
          <div className="mt-3">
            {sessionsQuery.isLoading ? (
              <p className="flex items-center gap-1.5 text-[11px] text-muted">
                <Loader2 className="size-3 animate-spin" />
                {t('settings.account.sessionsLoading')}
              </p>
            ) : sessionsQuery.isError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
                <p className="break-words">
                  {t('settings.account.sessionsLoadFailed')}
                  {sessionsQuery.error ? ` ${describeApiError(sessionsQuery.error, t)}` : ''}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2 h-6 px-2 text-[10px]"
                  onClick={() => void sessionsQuery.refetch()}
                >
                  {t('common.retry')}
                </Button>
              </div>
            ) : sessions.length === 0 ? (
              <p className="text-[11px] text-muted">{t('settings.account.sessionsEmpty')}</p>
            ) : (
              <div className="space-y-1.5">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    className="flex items-start justify-between gap-2 rounded-md border border-border bg-surface/50 p-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p
                          className="break-words text-[11px] font-medium text-foreground"
                          title={session.userAgent ?? undefined}
                        >
                          {session.userAgent || t('settings.account.unknownDevice')}
                        </p>
                        {session.current ? (
                          <Badge variant="success">
                            {t('settings.account.currentSession')}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[10px] leading-4 text-muted">
                        {t('settings.account.sessionCreated', {
                          time: formatDateTime(
                            session.createdAt,
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          ),
                        })}
                      </p>
                      <p className="text-[10px] leading-4 text-muted">
                        {t('settings.account.sessionLastSeen', {
                          time: formatDateTime(
                            session.lastSeenAt,
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          ),
                        })}
                      </p>
                      <p className="text-[10px] leading-4 text-muted">
                        {t('settings.account.sessionExpires', {
                          time: formatDateTime(
                            session.expiresAt,
                            locale,
                            settings.timezone,
                            settings.dateFormat,
                          ),
                        })}
                      </p>
                    </div>
                    {session.current ? null : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 shrink-0 px-2 text-[10px]"
                        disabled={revokingSessionId !== null || revokingOthers}
                        onClick={() => void revokeSession(session.id)}
                      >
                        {revokingSessionId === session.id ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <LogOut className="size-3" />
                        )}
                        {revokingSessionId === session.id
                          ? t('settings.account.signingOutSession')
                          : t('settings.account.signOutSession')}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {t('settings.account.revokeOthers')}
              </p>
              <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                {t('settings.account.revokeOthersHint')}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              onClick={() => void revokeOthers()}
              disabled={revokingOthers || revokingSessionId !== null}
            >
              {revokingOthers ? <Loader2 className="animate-spin" /> : <LogOut />}
              {revokingOthers
                ? t('settings.account.revokingOthers')
                : t('settings.account.revokeOthers')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppearanceSection({
  draft,
  update,
  errors,
}: {
  draft: Settings;
  update: UpdateSetting;
  errors: FieldErrors;
}) {
  const { t } = useAppSettings();
  const accentValid = /^#[0-9a-fA-F]{6}$/.test(draft.accentColor);
  return (
    <div>
      <SectionHeading title={t('settings.section.appearance')} />
      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="settings-theme">{t('settings.appearance.theme')}</Label>
            <Select
              id="settings-theme"
              value={draft.theme}
              onChange={(event) =>
                update('theme', event.target.value as Settings['theme'])
              }
            >
              <option value="dark">{t('setup.theme.dark')}</option>
              <option value="light">{t('setup.theme.light')}</option>
              <option value="system">{t('setup.theme.system')}</option>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="settings-font-family">{t('settings.appearance.font')}</Label>
            <Select
              id="settings-font-family"
              value={draft.fontFamily}
              onChange={(event) =>
                update('fontFamily', event.target.value as Settings['fontFamily'])
              }
            >
              <option value="default">{t('settings.appearance.fontDefault')}</option>
              <option value="inter">{t('settings.appearance.fontInter')}</option>
              <option value="system">{t('settings.appearance.fontSystem')}</option>
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="settings-accent">{t('settings.appearance.accent')}</Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={t('settings.appearance.accent')}
              value={accentValid ? draft.accentColor : '#3b82f6'}
              onChange={(event) => update('accentColor', event.target.value)}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-background p-0.5"
            />
            <Input
              id="settings-accent"
              value={draft.accentColor}
              onChange={(event) => update('accentColor', event.target.value)}
              maxLength={7}
              className={`font-mono ${errors.accentColor ? 'border-destructive' : ''}`}
            />
          </div>
          {errors.accentColor ? <FieldError errorKey={errors.accentColor} /> : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            id="settings-font-size"
            label={t('settings.appearance.fontSize')}
            value={draft.fontSize}
            onChange={(next) => {
              if (next !== null) update('fontSize', next);
            }}
            min={11}
            max={20}
            step={1}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="settings-density">{t('settings.appearance.density')}</Label>
            <Select
              id="settings-density"
              value={draft.density}
              onChange={(event) =>
                update('density', event.target.value as Settings['density'])
              }
            >
              <option value="comfortable">{t('settings.appearance.comfortable')}</option>
              <option value="compact">{t('settings.appearance.compact')}</option>
            </Select>
          </div>
        </div>

        <ToggleRow
          id="settings-animations"
          label={t('settings.appearance.animations')}
          checked={draft.animations}
          onCheckedChange={(checked) => update('animations', checked)}
        />
      </div>
    </div>
  );
}

function AgentSection({
  draft,
  update,
  errors,
}: {
  draft: Settings;
  update: UpdateSetting;
  errors: FieldErrors;
}) {
  const { t } = useAppSettings();
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: api.listModels,
    staleTime: 30_000,
  });
  const models: ModelWithProvider[] = modelsQuery.data?.models ?? [];

  const defaultModelMissing =
    draft.defaultModelId !== null &&
    !models.some((model) => model.id === draft.defaultModelId);
  const fallbackModelMissing =
    draft.defaultFallbackModelId !== null &&
    !models.some((model) => model.id === draft.defaultFallbackModelId);

  return (
    <div>
      <SectionHeading title={t('settings.section.agent')} />
      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="settings-default-mode">
              {t('settings.agent.defaultMode')}
            </Label>
            <Select
              id="settings-default-mode"
              value={draft.defaultMode}
              onChange={(event) =>
                update('defaultMode', event.target.value as AgentMode)
              }
            >
              {AGENT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(MODE_LABEL_KEYS[mode])}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="settings-default-model">
              {t('settings.agent.defaultModel')}
            </Label>
            <Select
              id="settings-default-model"
              value={draft.defaultModelId ?? ''}
              onChange={(event) =>
                update('defaultModelId', event.target.value || null)
              }
            >
              <option value="">{t('common.none')}</option>
              {defaultModelMissing && draft.defaultModelId ? (
                <option value={draft.defaultModelId}>{draft.defaultModelId}</option>
              ) : null}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.displayName} · {model.provider.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="settings-fallback-model">
            {t('settings.agent.fallbackModel')}
          </Label>
          <Select
            id="settings-fallback-model"
            value={draft.defaultFallbackModelId ?? ''}
            onChange={(event) =>
              update('defaultFallbackModelId', event.target.value || null)
            }
          >
            <option value="">{t('models.noFallback')}</option>
            {fallbackModelMissing && draft.defaultFallbackModelId ? (
              <option value={draft.defaultFallbackModelId}>
                {draft.defaultFallbackModelId}
              </option>
            ) : null}
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.displayName} · {model.provider.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            id="settings-max-steps"
            label={t('settings.agent.maxSteps')}
            value={draft.maxSteps}
            onChange={(next) => {
              if (next !== null) update('maxSteps', next);
            }}
            min={1}
            max={LIMITS.maxSteps}
          />
          <NumberField
            id="settings-max-runtime"
            label={t('settings.agent.maxRuntime')}
            value={Math.max(10, Math.round(draft.maxRuntimeMs / 1000))}
            onChange={(next) => {
              if (next !== null) update('maxRuntimeMs', next * 1000);
            }}
            min={10}
            max={LIMITS.maxRuntimeMs / 1000}
            step={10}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <NumberField
              id="settings-token-budget"
              label={t('settings.agent.tokenBudget')}
              hint={t('settings.agent.budgetUnlimited')}
              placeholder={t('settings.agent.budgetUnlimited')}
              value={draft.maxTokenBudget}
              onChange={(next) => update('maxTokenBudget', next)}
              min={1000}
              max={100_000_000}
              step={1000}
              nullable
            />
            {errors.maxTokenBudget ? (
              <FieldError errorKey={errors.maxTokenBudget} />
            ) : null}
          </div>
          <div className="grid content-start gap-1.5">
            <NumberField
              id="settings-cost-budget"
              label={t('settings.agent.costBudget')}
              hint={t('settings.agent.budgetUnlimited')}
              placeholder={t('settings.agent.budgetUnlimited')}
              value={draft.maxCostUsd}
              onChange={(next) => update('maxCostUsd', next)}
              min={0}
              max={1_000_000}
              step={0.01}
              integer={false}
              nullable
            />
            {errors.maxCostUsd ? <FieldError errorKey={errors.maxCostUsd} /> : null}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <NumberField
              id="settings-monthly-cost-budget"
              label={t('settings.agent.monthlyCostBudget')}
              hint={t('settings.agent.monthlyCostBudgetHint')}
              placeholder={t('settings.agent.budgetUnlimited')}
              value={draft.monthlyCostBudgetUsd}
              onChange={(next) => update('monthlyCostBudgetUsd', next)}
              min={0}
              max={1_000_000}
              step={0.01}
              integer={false}
              nullable
            />
            {errors.monthlyCostBudgetUsd ? (
              <FieldError errorKey={errors.monthlyCostBudgetUsd} />
            ) : null}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            id="settings-max-errors"
            label={t('settings.agent.maxErrors')}
            value={draft.maxConsecutiveErrors}
            onChange={(next) => {
              if (next !== null) update('maxConsecutiveErrors', next);
            }}
            min={1}
            max={LIMITS.maxConsecutiveErrors}
          />
          <NumberField
            id="settings-loop-threshold"
            label={t('settings.agent.loopThreshold')}
            value={draft.loopDetectionThreshold}
            onChange={(next) => {
              if (next !== null) update('loopDetectionThreshold', next);
            }}
            min={2}
            max={10}
          />
        </div>

        <div className="grid gap-1.5">
          <ToggleRow
            id="settings-auto-summarize"
            label={t('settings.agent.autoSummarize')}
            checked={draft.autoSummarize}
            onCheckedChange={(checked) => update('autoSummarize', checked)}
          />
          <ToggleRow
            id="settings-auto-retry"
            label={t('settings.agent.autoRetry')}
            checked={draft.autoRetry}
            onCheckedChange={(checked) => update('autoRetry', checked)}
          />
        </div>
      </div>
    </div>
  );
}

function PermissionsSection({
  draft,
  update,
}: {
  draft: Settings;
  update: UpdateSetting;
}) {
  const { t } = useAppSettings();
  return (
    <div>
      <SectionHeading
        title={t('settings.section.permissions')}
        description={t('settings.permissions.description')}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        {PERMISSION_ROWS.map((row) => {
          const value = draft[row.field];
          return (
            <div key={row.field} className="grid gap-1.5">
              <Label htmlFor={`settings-${row.field}`}>{t(row.labelKey)}</Label>
              <Select
                id={`settings-${row.field}`}
                value={value}
                onChange={(event) =>
                  update(row.field, event.target.value as PermissionDecision)
                }
              >
                {PERMISSION_DECISIONS.map((decision) => (
                  <option key={decision} value={decision}>
                    {t(PERMISSION_LABEL_KEYS[decision])}
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
      </div>
      <p className="mt-4 rounded-md border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] leading-4 text-warning">
        {t('settings.permissions.dangerNote')}
      </p>
    </div>
  );
}

function EditorSection({
  draft,
  update,
}: {
  draft: Settings;
  update: UpdateSetting;
}) {
  const { t } = useAppSettings();
  return (
    <div>
      <SectionHeading title={t('settings.section.editor')} />
      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            id="settings-editor-font-size"
            label={t('settings.editor.fontSize')}
            value={draft.editorFontSize}
            onChange={(next) => {
              if (next !== null) update('editorFontSize', next);
            }}
            min={10}
            max={24}
          />
          <NumberField
            id="settings-editor-tab-size"
            label={t('settings.editor.tabSize')}
            value={draft.editorTabSize}
            onChange={(next) => {
              if (next !== null) update('editorTabSize', next);
            }}
            min={1}
            max={8}
          />
        </div>
        <div className="grid gap-1.5">
          <ToggleRow
            id="settings-editor-word-wrap"
            label={t('settings.editor.wordWrap')}
            checked={draft.editorWordWrap}
            onCheckedChange={(checked) => update('editorWordWrap', checked)}
          />
          <ToggleRow
            id="settings-editor-minimap"
            label={t('settings.editor.minimap')}
            checked={draft.editorMinimap}
            onCheckedChange={(checked) => update('editorMinimap', checked)}
          />
        </div>
      </div>
    </div>
  );
}

function TerminalSection({
  draft,
  update,
  errors,
}: {
  draft: Settings;
  update: UpdateSetting;
  errors: FieldErrors;
}) {
  const { t } = useAppSettings();
  return (
    <div>
      <SectionHeading title={t('settings.section.terminal')} />
      <div className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            id="settings-terminal-font-size"
            label={t('settings.terminal.fontSize')}
            value={draft.terminalFontSize}
            onChange={(next) => {
              if (next !== null) update('terminalFontSize', next);
            }}
            min={10}
            max={24}
          />
          <NumberField
            id="settings-terminal-scrollback"
            label={t('settings.terminal.scrollback')}
            value={draft.terminalScrollback}
            onChange={(next) => {
              if (next !== null) update('terminalScrollback', next);
            }}
            min={500}
            max={50_000}
            step={500}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="settings-terminal-shell">{t('settings.terminal.shell')}</Label>
          <Input
            id="settings-terminal-shell"
            value={draft.terminalShell}
            onChange={(event) => update('terminalShell', event.target.value)}
            placeholder="/bin/bash"
            maxLength={64}
            className={`font-mono ${errors.terminalShell ? 'border-destructive' : ''}`}
          />
          {errors.terminalShell ? (
            <FieldError errorKey={errors.terminalShell} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DataSection() {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const [exporting, setExporting] = React.useState(false);
  const [clearOpen, setClearOpen] = React.useState(false);

  const exportData = async () => {
    setExporting(true);
    try {
      const blob = await api.exportData();
      const stamp = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(blob, `rumecode-export-${stamp}.json`);
      toast({ title: t('settings.data.export'), variant: 'success' });
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: describeApiError(error, t),
        variant: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const clearBrowserCache = () => {
    try {
      useUiStore.persist.clearStorage();
    } catch {
      // Storage may be unavailable in private browsing modes.
    }
    useUiStore.getState().resetLayout();
    setClearOpen(false);
    toast({ title: t('settings.data.clearCache'), variant: 'success' });
  };

  return (
    <div>
      <SectionHeading title={t('settings.section.data')} />
      <div className="space-y-3">
        <div className="rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {t('settings.data.export')}
              </p>
              <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                {t('settings.data.exportHint')}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              onClick={() => void exportData()}
              disabled={exporting}
            >
              {exporting ? <Loader2 className="animate-spin" /> : <Download />}
              {t('settings.data.exportButton')}
            </Button>
          </div>
        </div>

        <div className="rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {t('settings.data.cache')}
              </p>
              <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                {t('settings.data.cacheHint')}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              onClick={() => setClearOpen(true)}
            >
              <Eraser />
              {t('settings.data.clearCache')}
            </Button>
          </div>
        </div>

        <div className="rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {t('layout.restoreLayout')}
              </p>
              <p className="mt-1 max-w-xl text-[11px] leading-4 text-muted">
                {t('layout.panelHidden')}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              onClick={() => {
                useUiStore.getState().resetLayout();
                toast({ title: t('layout.restoreLayout'), variant: 'success' });
              }}
            >
              <RefreshCw />
              {t('layout.restoreLayout')}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title={t('settings.data.clearCache')}
        description={`${t('settings.data.cacheHint')} ${t('settings.data.confirm')}`}
        confirmLabel={t('settings.data.clearCache')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={clearBrowserCache}
      />
    </div>
  );
}

function AboutSection({
  username,
  onLogout,
  onRequestClose,
}: {
  username: string;
  onLogout: () => void;
  onRequestClose: () => void;
}) {
  const { t } = useAppSettings();
  const openBottomTab = useUiStore((state) => state.openBottomTab);
  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: api.getSetupStatus,
    staleTime: 30_000,
  });
  const version = setupQuery.data?.version ?? APP_VERSION;
  const rows: Array<{ label: string; value: React.ReactNode }> = [
    { label: t('settings.about.version'), value: version },
    {
      label: t('settings.about.repository'),
      value: (
        <a
          href={APP_REPOSITORY_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 break-all text-accent hover:underline"
        >
          {APP_REPOSITORY_URL.replace(/^https?:\/\//, '')}
          <ExternalLink className="size-3 shrink-0" />
        </a>
      ),
    },
    {
      label: t('settings.about.license'),
      value: (
        <a
          href={`${APP_REPOSITORY_URL}/blob/main/LICENSE`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          RumeCode Restricted License
          <ExternalLink className="size-3 shrink-0" />
        </a>
      ),
    },
    {
      label: t('settings.about.changelog'),
      value: (
        <a
          href={`${APP_REPOSITORY_URL}/blob/main/CHANGELOG.md`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          {t('settings.about.changelog')}
          <ExternalLink className="size-3 shrink-0" />
        </a>
      ),
    },
    {
      label: t('settings.about.logs'),
      value: (
        <Button
          variant="outline"
          size="sm"
          className="h-7"
          onClick={() => {
            openBottomTab('logs');
            onRequestClose();
          }}
        >
          <FileText />
          {t('panels.logs')}
        </Button>
      ),
    },
  ];

  return (
    <div>
      <SectionHeading title={t('settings.section.about')} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-foreground">RumeCode</p>
        <Badge variant="outline">{t('settings.about.selfHosted')}</Badge>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-background">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
          >
            <span className="text-muted">{row.label}</span>
            <span className="text-right font-medium text-foreground">{row.value}</span>
          </div>
        ))}
      </div>

      <UpdateCheckCard />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background p-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-foreground">
            {t('auth.loggedInAs', { username })}
          </p>
        </div>
        <Button variant="destructive" size="sm" className="h-7" onClick={onLogout}>
          <LogOut />
          {t('auth.logout')}
        </Button>
      </div>
    </div>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
  section,
  onSectionChange,
  user,
  onLogout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  user: { id: string; username: string };
  onLogout: () => void;
}) {
  const { t, settings: currentSettings } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = React.useState<Settings>(currentSettings);
  const [saving, setSaving] = React.useState(false);
  const [saveState, setSaveState] = React.useState<'idle' | 'saving' | 'saved'>('idle');

  const savingRef = React.useRef(false);
  const currentSettingsRef = React.useRef(currentSettings);
  currentSettingsRef.current = currentSettings;
  const previousSettingsRef = React.useRef(currentSettings);

  React.useEffect(() => {
    const previous = previousSettingsRef.current;
    previousSettingsRef.current = currentSettings;
    if (!open) return;
    setDraft((current) => (current === previous ? currentSettings : current));
  }, [currentSettings, open]);

  React.useEffect(() => {
    if (!open) {
      setSaveState('idle');
      return;
    }
    setDraft(currentSettingsRef.current);
    setSaveState('idle');
  }, [open]);

  const dirtyPatch = React.useMemo(
    () => buildSettingsPatch(currentSettings, draft),
    [currentSettings, draft],
  );
  const errors = React.useMemo(() => validateSettings(draft), [draft]);
  const dirty = Object.keys(dirtyPatch).length > 0;
  const hasErrors = Object.keys(errors).length > 0;
  const pendingRef = React.useRef<Partial<Settings>>({});
  pendingRef.current = dirtyPatch;
  const hasErrorsRef = React.useRef(false);
  hasErrorsRef.current = hasErrors;

  const persist = React.useCallback(
    async (manual: boolean): Promise<boolean> => {
      if (savingRef.current) return false;
      const patch = pendingRef.current;
      if (Object.keys(patch).length === 0) return true;
      if (hasErrorsRef.current) {
        if (manual) {
          toast({ title: t('errors.validation'), variant: 'warning' });
        }
        return false;
      }
      savingRef.current = true;
      setSaving(true);
      setSaveState('saving');
      try {
        const updated = await api.updateSettings(patch);
        previousSettingsRef.current = updated;
        queryClient.setQueryData(['settings'], updated);
        setDraft(updated);
        setSaveState('saved');
        if (manual) toast({ title: t('settings.saved'), variant: 'success' });
        return true;
      } catch (error) {
        setSaveState('idle');
        toast({
          title: t('settings.saveFailed'),
          description: describeApiError(error, t),
          variant: 'error',
        });
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [queryClient, t, toast],
  );

  React.useEffect(() => {
    if (!open) return;
    if (!dirty || hasErrors || saving) return;
    if (!draft.autoSave && !currentSettingsRef.current.autoSave) return;
    const delay = Math.max(300, Math.min(30_000, draft.autoSaveDelayMs || 1500));
    const timer = window.setTimeout(() => {
      void persist(false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, dirty, hasErrors, saving, draft, persist]);

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaveState('idle');
  }

  const isDraftSection = DRAFT_SECTIONS.includes(section);

  let content: React.ReactNode = null;
  if (section === 'general') {
    content = (
      <div>
        <GeneralSection draft={draft} update={update} errors={errors} />
        <AccountSection username={user.username} />
      </div>
    );
  } else if (section === 'appearance') {
    content = <AppearanceSection draft={draft} update={update} errors={errors} />;
  } else if (section === 'providers') {
    content = <SettingsProvidersSection />;
  } else if (section === 'models') {
    content = (
      <SettingsModelsSection
        defaultModelId={currentSettings.defaultModelId}
        defaultFallbackModelId={currentSettings.defaultFallbackModelId}
      />
    );
  } else if (section === 'agent') {
    content = <AgentSection draft={draft} update={update} errors={errors} />;
  } else if (section === 'permissions') {
    content = <PermissionsSection draft={draft} update={update} />;
  } else if (section === 'editor') {
    content = <EditorSection draft={draft} update={update} />;
  } else if (section === 'terminal') {
    content = <TerminalSection draft={draft} update={update} errors={errors} />;
  } else if (section === 'data') {
    content = <DataSection />;
  } else {
    content = (
      <AboutSection
        username={user.username}
        onLogout={onLogout}
        onRequestClose={() => onOpenChange(false)}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && dirty && !hasErrors && draft.autoSave) {
          void persist(false);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[86dvh] max-h-[86dvh] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <DialogTitle>{t('settings.title')}</DialogTitle>
          <DialogDescription>{t('settings.subtitle')}</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-sidebar p-1.5 sm:w-44 sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r"
            aria-label={t('settings.title')}
          >
            {SETTINGS_SECTIONS.map((item) => {
              const active = item === section;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => onSectionChange(item)}
                  aria-pressed={active}
                  className={`flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-xs transition-colors [&_svg]:size-3.5 [&_svg]:shrink-0 ${
                    active
                      ? 'bg-accent/12 text-accent'
                      : 'text-muted hover:bg-hover hover:text-foreground'
                  }`}
                >
                  {SECTION_ICONS[item]}
                  <span className="truncate">{t(SECTION_LABEL_KEYS[item])}</span>
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {content}
          </div>
        </div>

        <DialogFooter className="flex shrink-0 flex-row items-center justify-between gap-2 border-t border-border bg-surface px-4 py-2.5 sm:justify-between">
          <span className="min-w-0 truncate text-[11px] text-muted">
            {saving
              ? t('app.saving')
              : saveState === 'saved' && !dirty
                ? t('app.saved')
                : hasErrors
                  ? t('errors.validation')
                  : ''}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t('common.close')}
            </Button>
            {isDraftSection ? (
              <Button
                size="sm"
                onClick={() => void persist(true)}
                disabled={saving || !dirty || hasErrors}
              >
                {saving ? <Loader2 className="animate-spin" /> : null}
                {t('common.save')}
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
