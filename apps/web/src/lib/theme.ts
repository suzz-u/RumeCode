import type { Settings, ThemePreference } from '@rumecode/shared';

export function resolveThemePreference(preference: ThemePreference): 'dark' | 'light' {
  if (preference === 'system' && typeof window !== 'undefined') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return preference === 'light' ? 'light' : 'dark';
}

export function applyThemePreference(preference: ThemePreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolveThemePreference(preference);
}

export function applyAppearance(
  settings: Pick<
    Settings,
    | 'theme'
    | 'accentColor'
    | 'fontFamily'
    | 'fontSize'
    | 'animations'
    | 'density'
    | 'language'
  >,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolveThemePreference(settings.theme);
  root.dataset.font = settings.fontFamily;
  root.dataset.motion = settings.animations ? 'on' : 'off';
  root.dataset.density = settings.density;
  root.lang = settings.language;
  root.style.setProperty('--ui-font-scale', String(settings.fontSize / 14));
  root.style.setProperty('--accent', settings.accentColor);
}
