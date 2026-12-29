'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Search, Trash2 } from 'lucide-react';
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
  Skeleton,
  Textarea,
} from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { describeApiError } from './provider-form-dialog';
import { ConfirmDialog } from './confirm-dialog';
import { useToast } from './toast';

export function PromptTemplatesDialog({
  open,
  onOpenChange,
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsert: (content: string) => void;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [query, setQuery] = React.useState('');
  const [name, setName] = React.useState('');
  const [content, setContent] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: ['prompt-templates'],
    queryFn: api.listPromptTemplates,
    enabled: open,
  });

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setName('');
    setContent('');
    setError(null);
    setSaving(false);
  }, [open]);

  const templates = templatesQuery.data?.templates ?? [];
  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return templates;
    return templates.filter((template) =>
      `${template.name}\n${template.content}`.toLowerCase().includes(needle),
    );
  }, [query, templates]);

  const create = async () => {
    const trimmedName = name.trim();
    const trimmedContent = content.trim();
    if (!trimmedName || !trimmedContent || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.createPromptTemplate({ name: trimmedName, content: trimmedContent });
      await queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setName('');
      setContent('');
      toast({ title: t('promptTemplates.saved'), variant: 'success' });
    } catch (caught) {
      setError(describeApiError(caught, t));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!deletingId) return;
    try {
      await api.deletePromptTemplate(deletingId);
      await queryClient.invalidateQueries({ queryKey: ['prompt-templates'] });
      setDeletingId(null);
    } catch (caught) {
      setError(describeApiError(caught, t));
      setDeletingId(null);
    }
  };

  const deletingTemplate = templates.find((template) => template.id === deletingId) ?? null;

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{t('promptTemplates.title')}</DialogTitle>
            <DialogDescription>{t('promptTemplates.description')}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('promptTemplates.searchPlaceholder')}
                className="pl-8 font-normal"
                aria-label={t('promptTemplates.searchPlaceholder')}
              />
            </div>

            <div className="max-h-52 overflow-y-auto rounded-md border border-border bg-background">
              {templatesQuery.isLoading ? (
                <div className="space-y-2 p-2.5">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : filtered.length === 0 ? (
                <p className="px-3 py-6 text-center text-[11px] text-muted">
                  {t('promptTemplates.empty')}
                </p>
              ) : (
                filtered.map((template) => (
                  <div
                    key={template.id}
                    className="flex items-start gap-2 border-b border-border p-2.5 last:border-b-0"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onInsert(template.content);
                        onOpenChange(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block truncate text-xs font-medium text-foreground hover:text-accent">
                        {template.name}
                      </span>
                      <span className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-[11px] leading-4 text-muted">
                        {template.content}
                      </span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 shrink-0 text-destructive"
                      onClick={() => setDeletingId(template.id)}
                      aria-label={t('common.delete')}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))
              )}
            </div>

            <div className="grid gap-2 rounded-md border border-border bg-background p-2.5">
              <p className="text-xs font-medium text-foreground">
                {t('promptTemplates.new')}
              </p>
              <div className="grid gap-1">
                <Label htmlFor="prompt-template-name" className="text-[11px]">
                  {t('promptTemplates.name')}
                </Label>
                <Input
                  id="prompt-template-name"
                  className="h-8 text-xs"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('promptTemplates.namePlaceholder')}
                  disabled={saving}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="prompt-template-content" className="text-[11px]">
                  {t('promptTemplates.content')}
                </Label>
                <Textarea
                  id="prompt-template-content"
                  className="min-h-24 resize-y text-xs leading-5"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  placeholder={t('promptTemplates.contentPlaceholder')}
                  disabled={saving}
                />
              </div>
            </div>

            {error ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-4 text-destructive">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t('common.close')}
            </Button>
            <Button
              type="button"
              onClick={() => void create()}
              disabled={saving || !name.trim() || !content.trim()}
            >
              {saving ? <Loader2 className="animate-spin" /> : null}
              {t('promptTemplates.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deletingTemplate !== null}
        onOpenChange={(next) => {
          if (!next) setDeletingId(null);
        }}
        title={t('promptTemplates.delete')}
        description={t('promptTemplates.deleteConfirm', {
          name: deletingTemplate?.name ?? '',
        })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={remove}
      />
    </>
  );
}
