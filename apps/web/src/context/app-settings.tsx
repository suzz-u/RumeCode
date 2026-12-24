'use client';

import * as React from 'react';
import type { Locale, Settings } from '@rumecode/shared';
import { createTranslator, type MessageKey } from '@rumecode/i18n';
import { applyAppearance } from '@/lib/theme';

interface AppSettingsContextValue {
  settings: Settings;
  locale: Locale;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  isDark: boolean;
}

const AppSettingsContext = React.createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({
  settings,
  children,
}: {
  settings: Settings;
  children: React.ReactNode;
}) {
  const mediaQuery = React.useMemo(
    () =>
      typeof window !== 'undefined'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null,
    [],
  );

  React.useEffect(() => {
    const apply = () => applyAppearance(settings);
    apply();
    if (settings.theme !== 'system' || !mediaQuery) return;
    mediaQuery.addEventListener('change', apply);
    return () => mediaQuery.removeEventListener('change', apply);
  }, [settings, mediaQuery]);

  const value = React.useMemo<AppSettingsContextValue>(() => {
    const isDark =
      settings.theme === 'system'
        ? mediaQuery?.matches ?? true
        : settings.theme === 'dark';
    return {
      settings,
      locale: settings.language,
      t: createTranslator(settings.language),
      isDark,
    };
  }, [settings, mediaQuery]);

  return (
    <AppSettingsContext.Provider value={value}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings(): AppSettingsContextValue {
  const context = React.useContext(AppSettingsContext);
  if (!context) throw new Error('useAppSettings must be used inside AppSettingsProvider');
  return context;
}
