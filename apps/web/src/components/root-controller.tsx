'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Sparkles } from 'lucide-react';
import { Button, Skeleton } from '@rumecode/ui';
import type { SetupStatusDto } from '@rumecode/shared';
import { api, ApiClientError } from '@/lib/api';
import { applyThemePreference } from '@/lib/theme';
import { AppSettingsProvider } from '@/context/app-settings';
import { AppShell } from './app-shell';
import { LoginScreen } from './login-screen';
import { SetupWizard } from './setup-wizard';

function FullScreenLoading({ label }: { label: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex items-center justify-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-lg bg-accent text-white">
            <Sparkles className="size-4" />
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight">RumeCode</p>
            <p className="text-[11px] text-muted">{label}</p>
          </div>
        </div>
        <div className="space-y-2 rounded-lg border border-border bg-surface p-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    </div>
  );
}

function FullScreenError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-lg border border-border bg-surface p-5 text-center">
        <AlertTriangle className="mx-auto size-6 text-warning" />
        <h1 className="mt-3 text-base font-semibold text-foreground">RumeCode</h1>
        <p className="mt-1 break-words text-sm text-muted">{message}</p>
        <Button className="mt-4" onClick={onRetry}>
          <RefreshCw />
          Retry
        </Button>
      </div>
    </div>
  );
}

function AppRoot({
  user,
  onLogout,
}: {
  user: { id: string; username: string };
  onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    staleTime: Infinity,
  });

  React.useEffect(() => {
    if (settingsQuery.error instanceof ApiClientError && settingsQuery.error.status === 401) {
      onLogout();
    }
  }, [settingsQuery.error, onLogout]);

  if (settingsQuery.isLoading) return <FullScreenLoading label="Loading workspace…" />;
  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <FullScreenError
        message={
          settingsQuery.error instanceof Error
            ? settingsQuery.error.message
            : 'Could not load workspace settings.'
        }
        onRetry={() => void queryClient.invalidateQueries({ queryKey: ['settings'] })}
      />
    );
  }
  return (
    <AppSettingsProvider settings={settingsQuery.data}>
      <AppShell user={user} onLogout={onLogout} />
    </AppSettingsProvider>
  );
}

export function RootController() {
  const queryClient = useQueryClient();
  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: api.getSetupStatus,
    staleTime: 30_000,
  });
  const needsSetup = setupQuery.data?.needsSetup ?? false;
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: api.getMe,
    enabled: Boolean(setupQuery.data && !needsSetup),
    staleTime: 30_000,
  });

  React.useEffect(() => {
    if (setupQuery.data) applyThemePreference(setupQuery.data.theme);
  }, [setupQuery.data]);

  const handleLogout = React.useCallback(() => {
    void api.logout().catch(() => undefined);
    queryClient.clear();
    void queryClient.invalidateQueries();
  }, [queryClient]);

  if (setupQuery.isLoading) return <FullScreenLoading label="Starting…" />;
  if (setupQuery.isError || !setupQuery.data) {
    return (
      <FullScreenError
        message={
          setupQuery.error instanceof Error
            ? setupQuery.error.message
            : 'Could not reach the RumeCode API.'
        }
        onRetry={() => void setupQuery.refetch()}
      />
    );
  }

  if (setupQuery.data.needsSetup) {
    return (
      <SetupWizard
        initialLanguage={setupQuery.data.language}
        initialTheme={setupQuery.data.theme}
        onComplete={(language, theme) => {
          const next: SetupStatusDto = {
            ...setupQuery.data,
            needsSetup: false,
            language,
            theme,
          };
          queryClient.setQueryData(['setup-status'], next);
          void queryClient.invalidateQueries({ queryKey: ['me'] });
        }}
      />
    );
  }

  if (meQuery.isLoading) return <FullScreenLoading label="Checking session…" />;
  if (meQuery.isError) {
    return (
      <FullScreenError
        message={
          meQuery.error instanceof Error
            ? meQuery.error.message
            : 'Could not check the current session.'
        }
        onRetry={() => void meQuery.refetch()}
      />
    );
  }

  if (meQuery.data?.user) {
    return (
      <AppRoot
        user={meQuery.data.user}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <LoginScreen
      initialLanguage={setupQuery.data.language}
      initialTheme={setupQuery.data.theme}
      onLoggedIn={() => {
        void queryClient.invalidateQueries({ queryKey: ['me'] });
      }}
    />
  );
}
