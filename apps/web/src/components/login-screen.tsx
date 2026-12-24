'use client';

import * as React from 'react';
import { Loader2, LockKeyhole, Sparkles } from 'lucide-react';
import { Button, Input, Label } from '@rumecode/ui';
import type { Locale, ThemePreference } from '@rumecode/shared';
import { createTranslator } from '@rumecode/i18n';
import { api, ApiClientError } from '@/lib/api';
import { applyThemePreference } from '@/lib/theme';

export function LoginScreen({
  initialLanguage,
  initialTheme,
  onLoggedIn,
}: {
  initialLanguage: Locale;
  initialTheme: ThemePreference;
  onLoggedIn: () => void;
}) {
  const [language] = React.useState<Locale>(initialLanguage);
  const t = React.useMemo(() => createTranslator(language), [language]);
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    applyThemePreference(initialTheme);
  }, [initialTheme]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError(t('auth.invalid'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      onLoggedIn();
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.code === 'RATE_LIMITED') {
        setError(t('auth.rateLimited'));
      } else if (
        caught instanceof ApiClientError &&
        (caught.code === 'INVALID_CREDENTIALS' || caught.status === 401)
      ) {
        setError(t('auth.invalid'));
      } else {
        setError(caught instanceof Error ? caught.message : t('auth.loginFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex size-10 items-center justify-center rounded-lg bg-accent text-white">
            <Sparkles className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">{t('auth.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('auth.subtitle')}</p>
        </div>
        <form
          onSubmit={(event) => void submit(event)}
          className="space-y-4 rounded-lg border border-border bg-surface p-5"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="login-username">{t('auth.username')}</Label>
            <Input
              id="login-username"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="login-password">{t('auth.password')}</Label>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
            />
          </div>
          {error ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
            {submitting ? t('auth.loggingIn') : t('auth.login')}
          </Button>
        </form>
        <p className="mt-4 text-center text-[11px] text-muted">{t('app.tagline')}</p>
      </div>
    </div>
  );
}
