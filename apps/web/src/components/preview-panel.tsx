'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, FileImage, FileText } from 'lucide-react';
import { Skeleton } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import {
  isHtmlPath,
  isImagePath,
  isMarkdownPath,
  isPdfPath,
} from '@/lib/language';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { CodeBlock } from './code-block';
import { MarkdownContent } from './markdown-content';

export function PreviewPanel() {
  const { t } = useAppSettings();
  const projectId = useUiStore((state) => state.activeProjectId);
  const activePath = useEditorStore((state) => state.activePath);
  const draft = useEditorStore((state) =>
    state.activePath ? state.drafts[state.activePath] : undefined,
  );

  const image = activePath ? isImagePath(activePath) : false;
  const pdf = activePath ? isPdfPath(activePath) : false;
  const html = activePath ? isHtmlPath(activePath) : false;
  const markdown = activePath ? isMarkdownPath(activePath) : false;

  const fileQuery = useQuery({
    queryKey: ['file', projectId, activePath],
    queryFn: () => api.readFile(projectId!, activePath!),
    enabled: Boolean(projectId && activePath && !image && !pdf),
    staleTime: Infinity,
    retry: false,
  });

  if (!projectId || !activePath) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <Eye className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('editor.noFile')}</p>
        <p className="mt-1 text-xs text-muted">{t('editor.noFileHint')}</p>
      </div>
    );
  }

  if (image) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2.5 text-[11px] text-muted">
          <FileImage className="size-3.5" />
          <span className="truncate">{activePath}</span>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[radial-gradient(circle_at_center,var(--hover)_1px,transparent_1px)] [background-size:16px_16px] p-4">
          <img
            src={api.rawFileUrl(projectId, activePath, true)}
            alt={activePath}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      </div>
    );
  }

  if (pdf) {
    return (
      <iframe
        title={activePath}
        src={api.rawFileUrl(projectId, activePath, true)}
        className="h-full w-full border-0 bg-background"
      />
    );
  }

  if (fileQuery.isLoading) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (fileQuery.isError || !fileQuery.data || fileQuery.data.binary) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <FileText className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">
          {fileQuery.data?.binary ? t('files.binaryPreview') : t('editor.previewUnavailable')}
        </p>
      </div>
    );
  }

  const content = draft?.loaded ? draft.value : fileQuery.data.content;

  if (html) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2.5 text-[11px] text-muted">
          <Eye className="size-3.5" />
          <span className="truncate">{activePath}</span>
        </div>
        <iframe
          title={`${activePath} preview`}
          srcDoc={content}
          sandbox="allow-scripts allow-forms"
          className="min-h-0 flex-1 border-0 bg-white"
        />
      </div>
    );
  }

  if (markdown) {
    return (
      <div className="h-full overflow-y-auto p-4">
        <MarkdownContent content={content} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-2">
      <CodeBlock code={content} language={activePath.split('.').pop() ?? 'text'} />
    </div>
  );
}
