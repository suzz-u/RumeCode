'use client';

import * as React from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { Button, Input, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { useToast } from './toast';

export function WebPreviewPanel() {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const [url, setUrl] = React.useState('');
  const [loadedUrl, setLoadedUrl] = React.useState('');

  const load = () => {
    const value = url.trim();
    if (!value) return;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Invalid protocol');
      }
      setLoadedUrl(parsed.toString());
    } catch {
      toast({
        title: t('panels.webUrl'),
        description: t('panels.webPlaceholder'),
        variant: 'warning',
      });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border p-2">
        <Globe className="size-3.5 shrink-0 text-muted" />
        <Input
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') load();
          }}
          placeholder="http://localhost:3000"
          className="h-7 text-xs"
        />
        <Button size="sm" className="h-7" onClick={load}>
          {t('panels.webOpen')}
        </Button>
        {loadedUrl ? (
          <Tooltip content={t('panels.webExternal')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={() => window.open(loadedUrl, '_blank', 'noopener,noreferrer')}
              aria-label={t('panels.webExternal')}
            >
              <ExternalLink />
            </Button>
          </Tooltip>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 bg-surface">
        {loadedUrl ? (
          <iframe
            key={loadedUrl}
            title={t('panels.web')}
            src={loadedUrl}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            referrerPolicy="no-referrer"
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <Globe className="mb-2 size-5 text-muted" />
            <p className="text-xs text-muted">{t('panels.webPlaceholder')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
