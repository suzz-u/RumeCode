'use client';

import * as React from 'react';
import { Check, Copy, FileText } from 'lucide-react';
import { Button, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { languageLabel } from '@/lib/language';
import { ApplyCodeDialog } from './apply-code-dialog';

export function CodeBlock({
  code,
  language,
  projectId,
}: {
  code: string;
  language: string;
  projectId?: string | null;
}) {
  const { isDark, t } = useAppSettings();
  const [html, setHtml] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [applyOpen, setApplyOpen] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setHtml(null);
    void (async () => {
      try {
        const shiki = await import('shiki');
        const rendered = await shiki.codeToHtml(code, {
          lang: language === 'plaintext' ? 'text' : language,
          theme: isDark ? 'github-dark' : 'github-light',
        });
        if (!cancelled) setHtml(rendered);
      } catch {
        if (!cancelled) setHtml(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, language, isDark]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <div className="code-block not-prose my-3 overflow-hidden rounded-md border border-border bg-[#0d0d0f]">
        <div className="flex h-7 items-center justify-between border-b border-border bg-hover/40 px-2.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
            {languageLabel(language)}
          </span>
          <div className="flex items-center gap-1">
            {projectId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[10px]"
                onClick={() => setApplyOpen(true)}
              >
                <FileText className="size-3" />
                {t('codeBlock.applyToFile')}
              </Button>
            ) : null}
            <Tooltip content={copied ? t('common.copied') : t('common.copy')}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => void copy()}
                aria-label={copied ? t('common.copied') : t('common.copy')}
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              </Button>
            </Tooltip>
          </div>
        </div>
        {html ? (
          <div className="[&_pre]:!bg-transparent" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="overflow-x-auto p-3 text-[0.78rem] leading-6 text-foreground">
            <code>{code}</code>
          </pre>
        )}
      </div>
      {projectId && applyOpen ? (
        <ApplyCodeDialog
          open
          onOpenChange={setApplyOpen}
          projectId={projectId}
          code={code}
        />
      ) : null}
    </>
  );
}
