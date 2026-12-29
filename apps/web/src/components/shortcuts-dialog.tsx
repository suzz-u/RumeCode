'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@rumecode/ui';
import type { MessageKey } from '@rumecode/i18n';
import { useAppSettings } from '@/context/app-settings';

interface ShortcutItem {
  id: string;
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  keys: string[];
}

interface ShortcutCategory {
  id: string;
  titleKey: MessageKey;
  items: ShortcutItem[];
}

const SHORTCUT_CATEGORIES: ShortcutCategory[] = [
  {
    id: 'chat',
    titleKey: 'shortcuts.category.chat',
    items: [
      {
        id: 'send',
        labelKey: 'shortcuts.chat.send',
        descriptionKey: 'shortcuts.chat.sendHint',
        keys: ['Enter'],
      },
      {
        id: 'newline',
        labelKey: 'shortcuts.chat.newline',
        descriptionKey: 'shortcuts.chat.newlineHint',
        keys: ['Shift', 'Enter'],
      },
    ],
  },
  {
    id: 'navigation',
    titleKey: 'shortcuts.category.navigation',
    items: [
      {
        id: 'newChat',
        labelKey: 'shortcuts.navigation.newChat',
        descriptionKey: 'shortcuts.navigation.newChatHint',
        keys: ['Mod', 'Shift', 'O'],
      },
      {
        id: 'palette',
        labelKey: 'shortcuts.navigation.palette',
        descriptionKey: 'shortcuts.navigation.paletteHint',
        keys: ['Mod', 'K'],
      },
      {
        id: 'search',
        labelKey: 'shortcuts.navigation.search',
        descriptionKey: 'shortcuts.navigation.searchHint',
        keys: ['/'],
      },
      {
        id: 'settings',
        labelKey: 'shortcuts.navigation.settings',
        descriptionKey: 'shortcuts.navigation.settingsHint',
        keys: ['Mod', ','],
      },
    ],
  },
  {
    id: 'panels',
    titleKey: 'shortcuts.category.panels',
    items: [
      {
        id: 'sidebar',
        labelKey: 'shortcuts.panels.sidebar',
        descriptionKey: 'shortcuts.panels.sidebarHint',
        keys: ['Mod', 'B'],
      },
      {
        id: 'bottom',
        labelKey: 'shortcuts.panels.bottom',
        descriptionKey: 'shortcuts.panels.bottomHint',
        keys: ['Mod', 'J'],
      },
    ],
  },
  {
    id: 'terminal',
    titleKey: 'shortcuts.category.terminal',
    items: [
      {
        id: 'copy',
        labelKey: 'shortcuts.terminal.copy',
        descriptionKey: 'shortcuts.terminal.copyHint',
        keys: ['Mod', 'Shift', 'C'],
      },
      {
        id: 'paste',
        labelKey: 'shortcuts.terminal.paste',
        descriptionKey: 'shortcuts.terminal.pasteHint',
        keys: ['Mod', 'Shift', 'V'],
      },
    ],
  },
  {
    id: 'general',
    titleKey: 'shortcuts.category.general',
    items: [
      {
        id: 'help',
        labelKey: 'shortcuts.general.help',
        descriptionKey: 'shortcuts.general.helpHint',
        keys: ['?'],
      },
      {
        id: 'close',
        labelKey: 'shortcuts.general.close',
        descriptionKey: 'shortcuts.general.closeHint',
        keys: ['Esc'],
      },
    ],
  },
];

function keyLabel(key: string, isMac: boolean): string {
  if (key === 'Mod') return isMac ? '⌘' : 'Ctrl';
  return key;
}

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useAppSettings();
  const [isMac, setIsMac] = React.useState(false);
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const platform = navigator.platform || navigator.userAgent || '';
    setIsMac(/Mac|iPhone|iPad|iPod/i.test(platform));
  }, []);

  React.useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const categories = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return SHORTCUT_CATEGORIES.map((category) => ({
      ...category,
      items: category.items.filter((item) => {
        if (!needle) return true;
        const keys = item.keys
          .map((key) => (key === 'Mod' ? 'mod ctrl cmd ⌘' : key))
          .join(' ');
        const haystack = `${t(item.labelKey)} ${t(item.descriptionKey)} ${keys}`.toLowerCase();
        return haystack.includes(needle);
      }),
    })).filter((category) => category.items.length > 0);
  }, [query, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[82vh] w-[calc(100vw-2rem)] max-w-[640px] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('shortcuts.description')}</DialogDescription>
        </DialogHeader>
        <div className="shrink-0 border-b border-border px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('shortcuts.searchPlaceholder')}
              aria-label={t('shortcuts.searchPlaceholder')}
              className="h-8 pl-8 text-xs"
              autoFocus
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {categories.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">{t('shortcuts.noResults')}</p>
          ) : (
            <div className="space-y-4">
              {categories.map((category) => (
                <section key={category.id}>
                  <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted">
                    {t(category.titleKey)}
                  </h3>
                  <div className="overflow-hidden rounded-md border border-border bg-background">
                    {category.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-foreground">{t(item.labelKey)}</p>
                          <p className="mt-0.5 text-[11px] leading-4 text-muted">
                            {t(item.descriptionKey)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {item.keys.map((key, index) => (
                            <React.Fragment key={`${item.id}-${key}-${index}`}>
                              {index > 0 ? (
                                <span className="text-[10px] text-muted">+</span>
                              ) : null}
                              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-foreground shadow-sm">
                                {keyLabel(key, isMac)}
                              </kbd>
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
