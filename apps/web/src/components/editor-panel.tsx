'use client';

import * as React from 'react';
import Editor from '@monaco-editor/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  FileCode2,
  Loader2,
  Save,
  X,
} from 'lucide-react';
import {
  Button,
  Skeleton,
  Tooltip,
} from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';
import { languageFromPath, languageLabel } from '@/lib/language';
import { loadMonaco } from '@/lib/monaco-loader';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { ConfirmDialog } from './confirm-dialog';

function defineMonacoThemes(monaco: {
  editor: {
    defineTheme: (name: string, theme: Record<string, unknown>) => void;
  };
}) {
  monaco.editor.defineTheme('rumecode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#18181B',
      'editor.foreground': '#F5F5F7',
      'editorLineNumber.foreground': '#5B5B66',
      'editorLineNumber.activeForeground': '#A1A1AA',
      'editor.selectionBackground': '#3B82F655',
      'editor.inactiveSelectionBackground': '#3B82F633',
      'editor.lineHighlightBackground': '#24242880',
      'editorCursor.foreground': '#3B82F6',
      'editorIndentGuide.background1': '#2A2A30',
      'editorIndentGuide.activeBackground1': '#3F3F48',
      'editorWidget.background': '#18181B',
      'editorWidget.border': '#2A2A30',
      'input.background': '#0D0D0F',
      'input.border': '#2A2A30',
      'list.hoverBackground': '#242428',
      'list.activeSelectionBackground': '#3B82F633',
      'scrollbarSlider.background': '#2A2A3099',
    },
  });
  monaco.editor.defineTheme('rumecode-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#FFFFFF',
      'editor.foreground': '#18181B',
      'editorLineNumber.foreground': '#A1A1AA',
      'editorLineNumber.activeForeground': '#52525B',
      'editor.selectionBackground': '#2563EB33',
      'editor.inactiveSelectionBackground': '#2563EB22',
      'editor.lineHighlightBackground': '#F4F4F580',
      'editorCursor.foreground': '#2563EB',
      'editorIndentGuide.background1': '#E4E4E7',
      'editorIndentGuide.activeBackground1': '#D4D4D8',
      'editorWidget.background': '#FFFFFF',
      'editorWidget.border': '#E4E4E7',
      'input.background': '#FAFAFA',
      'input.border': '#E4E4E7',
      'list.hoverBackground': '#ECECF0',
      'list.activeSelectionBackground': '#2563EB22',
      'scrollbarSlider.background': '#E4E4E799',
    },
  });
}

type MonacoLoadState =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'error'; message: string | null };

function FileEditor({
  projectId,
  path,
  onCloseRequest,
}: {
  projectId: string;
  path: string;
  onCloseRequest: (path: string) => void;
}) {
  const { t, settings, isDark } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const draft = useEditorStore((state) => state.drafts[path]);
  const initializeDraft = useEditorStore((state) => state.initializeDraft);
  const setDraft = useEditorStore((state) => state.setDraft);
  const markSaved = useEditorStore((state) => state.markSaved);
  const setSelection = useEditorStore((state) => state.setSelection);
  const [saving, setSaving] = React.useState(false);
  const savingRef = React.useRef(false);
  const saveRef = React.useRef<(manual?: boolean) => Promise<void>>(async () => undefined);
  const selectionTimer = React.useRef<number | null>(null);
  const [cursor, setCursor] = React.useState({ line: 1, column: 1 });
  const [monacoState, setMonacoState] = React.useState<MonacoLoadState>({
    status: 'loading',
  });
  const [monacoRetryKey, setMonacoRetryKey] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setMonacoState({ status: 'loading' });
    void loadMonaco()
      .then(() => {
        if (!cancelled) setMonacoState({ status: 'ready' });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setMonacoState({
          status: 'error',
          message: error instanceof Error ? error.message : null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [monacoRetryKey]);

  const fileQuery = useQuery({
    queryKey: ['file', projectId, path],
    queryFn: () => api.readFile(projectId, path),
    staleTime: Infinity,
    retry: false,
  });

  React.useEffect(() => {
    return () => {
      if (selectionTimer.current) window.clearTimeout(selectionTimer.current);
      setSelection(null);
    };
  }, [path, setSelection]);

  React.useEffect(() => {
    if (fileQuery.data && !fileQuery.data.binary && !draft?.loaded) {
      initializeDraft(path, fileQuery.data.content);
    }
  }, [fileQuery.data, draft?.loaded, initializeDraft, path]);

  const save = React.useCallback(
    async (manual = false) => {
      if (savingRef.current) return;
      const current = useEditorStore.getState().drafts[path];
      if (!current?.loaded || !current.dirty) return;
      const valueToSave = current.value;
      savingRef.current = true;
      setSaving(true);
      try {
        await api.writeFile(projectId, path, valueToSave);
        markSaved(path, valueToSave);
        void queryClient.invalidateQueries({ queryKey: ['file', projectId, path] });
        void queryClient.invalidateQueries({ queryKey: ['git', projectId] });
        if (manual) toast({ title: t('editor.saved'), description: path, variant: 'success' });
      } catch (error) {
        toast({
          title: t('editor.saveFailed'),
          description: error instanceof Error ? error.message : undefined,
          variant: 'error',
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [markSaved, path, projectId, queryClient, t, toast],
  );

  React.useEffect(() => {
    saveRef.current = save;
  }, [save]);

  React.useEffect(() => {
    if (!settings.autoSave || !draft?.dirty) return;
    const timer = window.setTimeout(() => {
      void saveRef.current(false);
    }, settings.autoSaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [draft?.value, draft?.dirty, settings.autoSave, settings.autoSaveDelayMs]);

  if (fileQuery.isLoading) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (fileQuery.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <AlertTriangle className="mb-2 size-5 text-warning" />
        <p className="text-sm font-medium text-foreground">{t('editor.readFailed')}</p>
        <p className="mt-1 break-words text-xs text-muted">
          {fileQuery.error instanceof Error ? fileQuery.error.message : path}
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => onCloseRequest(path)}>
          <X />
          {t('editor.closeTab')}
        </Button>
      </div>
    );
  }
  if (fileQuery.data?.binary) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <FileCode2 className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('files.binaryPreview')}</p>
        <p className="mt-1 text-xs text-muted">{t('editor.binary')}</p>
      </div>
    );
  }
  if (!draft?.loaded) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const language = languageFromPath(path);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] text-muted">{path}</span>
          <span className="shrink-0 rounded border border-border px-1 py-0.5 text-[9px] uppercase text-muted">
            {languageLabel(language)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {saving ? (
            <span className="flex items-center gap-1 text-[10px] text-muted">
              <Loader2 className="size-3 animate-spin" />
              {t('app.saving')}
            </span>
          ) : draft.dirty ? (
            <span className="text-[10px] text-warning">{t('editor.unsaved')}</span>
          ) : null}
          <Tooltip content={`${t('editor.save')} (Ctrl/⌘+S)`}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              disabled={saving || !draft.dirty}
              onClick={() => void save(true)}
              aria-label={t('editor.save')}
            >
              <Save />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {monacoState.status === 'loading' ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-5 text-center">
            <Loader2 className="size-4 animate-spin text-muted" />
            <p className="text-xs text-muted">{t('editor.loading')}</p>
          </div>
        ) : monacoState.status === 'error' ? (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <AlertTriangle className="mb-2 size-5 text-warning" />
            <p className="text-sm font-medium text-foreground">{t('editor.loadFailed')}</p>
            {monacoState.message ? (
              <p className="mt-1 break-words text-xs text-muted">{monacoState.message}</p>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => setMonacoRetryKey((value) => value + 1)}
            >
              {t('editor.retry')}
            </Button>
          </div>
        ) : (
          <Editor
            height="100%"
            path={`${projectId}/${path}`}
            language={language}
            value={draft.value}
            theme={isDark ? 'rumecode-dark' : 'rumecode-light'}
            loading={<span className="text-xs text-muted">{t('editor.loading')}</span>}
            beforeMount={defineMonacoThemes}
            onMount={(editor, monaco) => {
              editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
                void saveRef.current(true);
              });
              editor.onDidChangeCursorPosition((event) => {
                setCursor({
                  line: event.position.lineNumber,
                  column: event.position.column,
                });
              });
              editor.onDidChangeCursorSelection(() => {
                if (selectionTimer.current) window.clearTimeout(selectionTimer.current);
                selectionTimer.current = window.setTimeout(() => {
                  const model = editor.getModel();
                  const selection = editor.getSelection();
                  if (model && selection && !selection.isEmpty()) {
                    const text = model.getValueInRange(selection);
                    setSelection(text.trim() ? { path, text: text.slice(0, 100_000) } : null);
                  } else {
                    setSelection(null);
                  }
                }, 180);
              });
            }}
            onChange={(value) => setDraft(path, value ?? '')}
            options={{
              automaticLayout: true,
              fontSize: settings.editorFontSize,
              tabSize: settings.editorTabSize,
              wordWrap: settings.editorWordWrap ? 'on' : 'off',
              minimap: { enabled: settings.editorMinimap },
              fontFamily: "'JetBrains Mono', monospace",
              scrollBeyondLastLine: false,
              smoothScrolling: settings.animations,
              cursorBlinking: settings.animations ? 'smooth' : 'solid',
              padding: { top: 8, bottom: 8 },
              renderLineHighlight: 'line',
              lineNumbersMinChars: 3,
              glyphMargin: false,
              folding: true,
              bracketPairColorization: { enabled: true },
              guides: { bracketPairs: true, indentation: true },
              scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
              overviewRulerBorder: false,
              fixedOverflowWidgets: true,
            }}
          />
        )}
      </div>
      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border px-2.5 text-[10px] text-muted">
        <span>{t('editor.lineColumn', { line: cursor.line, column: cursor.column })}</span>
        <span>{settings.editorTabSize} spaces</span>
      </div>
    </div>
  );
}

export function EditorPanel() {
  const { t } = useAppSettings();
  const projectId = useUiStore((state) => state.activeProjectId);
  const tabs = useEditorStore((state) => state.tabs);
  const activePath = useEditorStore((state) => state.activePath);
  const drafts = useEditorStore((state) => state.drafts);
  const setActiveTab = useEditorStore((state) => state.setActiveTab);
  const closeTab = useEditorStore((state) => state.closeTab);
  const discardDraft = useEditorStore((state) => state.discardDraft);
  const clearAll = useEditorStore((state) => state.clearAll);
  const [closeCandidate, setCloseCandidate] = React.useState<string | null>(null);
  const previousProject = React.useRef<string | null>(projectId);

  React.useEffect(() => {
    if (previousProject.current !== projectId) {
      clearAll();
      previousProject.current = projectId;
    }
  }, [projectId, clearAll]);

  if (!projectId) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-5 text-center">
        <FileCode2 className="mb-2 size-5 text-muted" />
        <p className="text-sm font-medium text-foreground">{t('panels.noProject')}</p>
      </div>
    );
  }

  const requestClose = (path: string) => {
    if (drafts[path]?.dirty) setCloseCandidate(path);
    else closeTab(path);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-border bg-sidebar">
        {tabs.length === 0 ? (
          <div className="flex items-center px-3 text-[11px] text-muted">{t('editor.title')}</div>
        ) : null}
        {tabs.map((tab) => {
          const active = tab.path === activePath;
          const dirty = drafts[tab.path]?.dirty ?? false;
          return (
            <div
              key={tab.path}
              className={`group flex min-w-0 max-w-[220px] items-center gap-1.5 border-r border-border px-2.5 text-[11px] ${
                active ? 'bg-background text-foreground' : 'text-muted hover:bg-hover hover:text-foreground'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTab(tab.path)}
                className="flex min-w-0 items-center gap-1.5"
                title={tab.path}
              >
                <FileCode2 className="size-3 shrink-0 text-muted" />
                <span className="truncate">{tab.name}</span>
                {dirty ? <span className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
              </button>
              <button
                type="button"
                onClick={() => requestClose(tab.path)}
                className="flex size-4 shrink-0 items-center justify-center rounded text-muted opacity-70 hover:bg-hover hover:text-foreground group-hover:opacity-100"
                aria-label={t('editor.closeTab')}
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
      </div>
      <div className="min-h-0 flex-1">
        {activePath ? (
          <FileEditor
            key={`${projectId}:${activePath}`}
            projectId={projectId}
            path={activePath}
            onCloseRequest={requestClose}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <FileCode2 className="mb-2 size-5 text-muted" />
            <p className="text-sm font-medium text-foreground">{t('editor.noFile')}</p>
            <p className="mt-1 text-xs text-muted">{t('editor.noFileHint')}</p>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(closeCandidate)}
        onOpenChange={(open) => {
          if (!open) setCloseCandidate(null);
        }}
        title={t('editor.closeTab')}
        description={t('editor.unsavedConfirm')}
        confirmLabel={t('editor.closeTab')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (!closeCandidate) return;
          discardDraft(closeCandidate);
          closeTab(closeCandidate);
          setCloseCandidate(null);
        }}
      />
    </div>
  );
}
