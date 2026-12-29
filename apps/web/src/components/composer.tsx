'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AtSign,
  Command,
  File as FileIcon,
  FileText,
  Folder,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  MousePointer2,
  Paperclip,
  Send,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Tooltip,
} from '@rumecode/ui';
import {
  LIMITS,
  formatBytes as formatSharedBytes,
  type ChatAttachment,
  type ChatDetailsDto,
} from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, type RunnerFileNode } from '@/lib/api';
import { isTextAttachment } from '@/lib/language';
import { useEditorStore } from '@/store/editor';
import { PromptTemplatesDialog } from './prompt-templates-dialog';
import { useToast } from './toast';

export const SLASH_COMMANDS = [
  'help',
  'new',
  'clear',
  'compact',
  'model',
  'provider',
  'usage',
  'status',
  'plan',
  'agent',
  'ask',
  'undo',
  'redo',
  'diff',
  'review',
  'init',
  'export',
  'settings',
];

interface MentionCandidate {
  value: string;
  insertText: string;
  label: string;
  detail: string;
  icon: React.ReactNode;
  searchText: string;
}

function flattenTree(
  nodes: RunnerFileNode[],
  files: RunnerFileNode[],
  folders: RunnerFileNode[],
): void {
  for (const node of nodes) {
    if (node.type === 'directory') {
      folders.push(node);
      if (node.children) flattenTree(node.children, files, folders);
    } else if (node.type === 'file' || node.type === 'symlink') {
      files.push(node);
    }
  }
}

function mentionPath(path: string): string {
  return /\s/.test(path) ? `"${path}"` : path;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export function Composer({
  chat,
  projectId,
  modelReady,
  visionEnabled,
  sending,
  stopping,
  onSend,
  onStop,
  onSlashCommand,
  onPickModel,
}: {
  chat: ChatDetailsDto;
  projectId: string | null;
  modelReady: boolean;
  visionEnabled: boolean;
  sending: boolean;
  stopping: boolean;
  onSend: (
    content: string,
    attachments: ChatAttachment[],
    selectionContext?: { path: string; text: string },
  ) => Promise<void>;
  onStop: () => void;
  onSlashCommand: (command: string) => void;
  onPickModel: () => void;
}) {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const selection = useEditorStore((state) => state.selection);
  const [value, setValue] = React.useState('');
  const [attachments, setAttachments] = React.useState<ChatAttachment[]>([]);
  const [dragging, setDragging] = React.useState(false);
  const [mentionState, setMentionState] = React.useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [slashQuery, setSlashQuery] = React.useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const imageInputRef = React.useRef<HTMLInputElement | null>(null);

  const isRunning = chat.status === 'running' || chat.status === 'queued';
  const blocked = chat.status === 'paused' || chat.status === 'awaiting_approval';

  const mentionTreeQuery = useQuery({
    queryKey: ['mention-tree', projectId],
    queryFn: () => api.tree(projectId!, { path: '', depth: 3, showIgnored: false }),
    enabled: Boolean(projectId) && mentionState !== null,
    staleTime: 20_000,
  });

  const treeIndex = React.useMemo(() => {
    const files: RunnerFileNode[] = [];
    const folders: RunnerFileNode[] = [];
    if (mentionTreeQuery.data?.entries) {
      flattenTree(mentionTreeQuery.data.entries, files, folders);
    }
    return { files, folders };
  }, [mentionTreeQuery.data]);

  const mentionCandidates = React.useMemo<MentionCandidate[]>(() => {
    if (!mentionState) return [];
    const query = mentionState.query;
    const specials: MentionCandidate[] = [
      {
        value: '@git',
        insertText: '@git',
        label: 'git',
        detail: t('chat.mentions.git'),
        icon: <GitBranch />,
        searchText: 'git status diff',
      },
      {
        value: '@terminal',
        insertText: '@terminal',
        label: 'terminal',
        detail: t('chat.mentions.terminal'),
        icon: <Terminal />,
        searchText: 'terminal command output',
      },
      {
        value: '@selection',
        insertText: '@selection',
        label: 'selection',
        detail: selection
          ? `${selection.path} · ${formatSharedBytes(Math.min(selection.text.length, 100_000))}`
          : t('chat.mentions.noSelection'),
        icon: <MousePointer2 />,
        searchText: 'selection editor',
      },
    ];
    const lower = query.toLowerCase();
    const wantsFiles = lower.startsWith('file:');
    const wantsFolders = lower.startsWith('folder:');
    const fileQuery = wantsFiles ? lower.slice('file:'.length) : lower;
    const folderQuery = wantsFolders ? lower.slice('folder:'.length) : lower;
    const results: MentionCandidate[] = [];
    if (!wantsFiles && !wantsFolders) {
      for (const special of specials) {
        if (!lower || special.searchText.includes(lower) || special.label.includes(lower)) {
          results.push(special);
        }
      }
    }
    if (!wantsFolders) {
      for (const file of treeIndex.files) {
        if (fileQuery && !file.path.toLowerCase().includes(fileQuery)) continue;
        results.push({
          value: `@file:${mentionPath(file.path)}`,
          insertText: `@file:${mentionPath(file.path)}`,
          label: file.name,
          detail: file.path,
          icon: <FileIcon />,
          searchText: file.path,
        });
        if (results.length >= 50) break;
      }
    }
    if (!wantsFiles) {
      for (const folder of treeIndex.folders) {
        if (folderQuery && !folder.path.toLowerCase().includes(folderQuery)) continue;
        results.push({
          value: `@folder:${mentionPath(folder.path)}`,
          insertText: `@folder:${mentionPath(folder.path)}`,
          label: `${folder.name}/`,
          detail: folder.path,
          icon: <Folder />,
          searchText: folder.path,
        });
        if (results.length >= 80) break;
      }
    }
    return results;
  }, [mentionState, selection, t, treeIndex]);

  const slashCandidates = React.useMemo(() => {
    if (slashQuery === null) return [];
    const query = slashQuery.toLowerCase();
    return SLASH_COMMANDS.filter((command) => command.startsWith(query)).slice(0, 12);
  }, [slashQuery]);

  React.useEffect(() => {
    setHighlight(0);
  }, [mentionState?.query, slashQuery]);

  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(160, Math.max(40, textarea.scrollHeight))}px`;
  }, [value]);

  const updateMenus = (nextValue: string, cursor: number) => {
    if (nextValue.startsWith('/') && !nextValue.includes(' ') && !nextValue.includes('\n')) {
      setSlashQuery(nextValue.slice(1));
      setMentionState(null);
      return;
    }
    setSlashQuery(null);
    const before = nextValue.slice(0, cursor);
    const match = /(?:^|\s)@([^\s]*)$/.exec(before);
    if (!match) {
      setMentionState(null);
      return;
    }
    const atIndex = before.lastIndexOf('@');
    setMentionState({
      start: atIndex,
      end: cursor,
      query: match[1] ?? '',
    });
  };

  const attachFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const next = [...attachments];
    let skippedForLimit = false;
    for (const file of files) {
      if (next.length >= LIMITS.maxAttachments) {
        skippedForLimit = true;
        break;
      }
      const isImage = file.type.startsWith('image/');
      if (isImage) {
        if (!visionEnabled) {
          toast({ title: t('chat.imagesOnlyForVision'), variant: 'warning' });
          continue;
        }
        if (file.size > LIMITS.maxAttachmentBytes) {
          toast({
            title: t('chat.attachmentTooLarge', { size: '5 MB' }),
            description: file.name,
            variant: 'error',
          });
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          next.push({
            kind: 'image',
            name: file.name,
            mime: file.type || 'image/png',
            size: file.size,
            dataBase64: base64,
          });
        } catch {
          toast({ title: t('errors.uploadFailed'), description: file.name, variant: 'error' });
        }
      } else {
        if (file.size > LIMITS.maxTextAttachmentBytes) {
          toast({
            title: t('chat.attachmentTooLarge', { size: '256 KB' }),
            description: file.name,
            variant: 'error',
          });
          continue;
        }
        try {
          const text = await file.text();
          next.push({
            kind: 'text',
            name: file.name,
            mime: file.type || (isTextAttachment(file) ? 'text/plain' : 'application/octet-stream'),
            size: file.size,
            text,
          });
        } catch {
          toast({ title: t('errors.uploadFailed'), description: file.name, variant: 'error' });
        }
      }
    }
    setAttachments(next);
    if (skippedForLimit) {
      toast({
        title: t('chat.attachments', { count: LIMITS.maxAttachments }),
        description: t('chat.attachmentTooLarge', { size: `${LIMITS.maxAttachments} files` }),
        variant: 'warning',
      });
    }
  };

  const insertAtCursor = (insertText: string, replaceStart?: number, replaceEnd?: number) => {
    const textarea = textareaRef.current;
    const start = replaceStart ?? textarea?.selectionStart ?? value.length;
    const end = replaceEnd ?? textarea?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${insertText}${value.slice(end)}`;
    setValue(next);
    setMentionState(null);
    setSlashQuery(null);
    requestAnimationFrame(() => {
      const cursor = start + insertText.length;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(cursor, cursor);
    });
  };

  const chooseMention = (candidate: MentionCandidate) => {
    if (!mentionState) return;
    insertAtCursor(`${candidate.insertText} `, mentionState.start, mentionState.end);
  };

  const executeSlash = (command: string) => {
    const clean = command.replace(/^\//, '');
    setValue('');
    setSlashQuery(null);
    onSlashCommand(clean);
  };

  const send = async () => {
    const trimmed = value.trim();
    if (!sending && /^\/\S+$/.test(trimmed)) {
      executeSlash(trimmed);
      return;
    }
    if (sending || isRunning || blocked) return;
    if (!modelReady) {
      onPickModel();
      return;
    }
    if (!trimmed && attachments.length === 0) return;
    const selectionContext =
      trimmed.includes('@selection') && selection
        ? { path: selection.path, text: selection.text }
        : undefined;
    try {
      await onSend(trimmed, attachments, selectionContext);
      setValue('');
      setAttachments([]);
      setMentionState(null);
      setSlashQuery(null);
    } catch {
      // Keep the draft and attachments so the user can retry.
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const menuOpen = mentionCandidates.length > 0 || slashCandidates.length > 0;
    if (mentionCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setHighlight((current) => (current + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setHighlight((current) => (current - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionState(null);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const candidate = mentionCandidates[Math.min(highlight, mentionCandidates.length - 1)];
        if (candidate) chooseMention(candidate);
        return;
      }
    }
    if (slashCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setHighlight((current) => (current + 1) % slashCandidates.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setHighlight((current) => (current - 1 + slashCandidates.length) % slashCandidates.length);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setSlashQuery(null);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const command = slashCandidates[Math.min(highlight, slashCandidates.length - 1)];
        if (command) executeSlash(command);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
      return;
    }
    if (event.key === 'Escape' && menuOpen) {
      setMentionState(null);
      setSlashQuery(null);
    }
  };

  return (
    <div className="shrink-0 border-t border-border bg-background px-2.5 py-2.5 sm:px-4">
      <div
        className={`relative rounded-lg border bg-surface transition-colors ${
          dragging ? 'border-accent bg-accent/5' : 'border-border focus-within:border-accent/60'
        }`}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          setDragging(false);
          void attachFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {mentionCandidates.length > 0 ? (
          <div className="absolute bottom-full left-0 z-40 mb-1 max-h-60 w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-lg">
            <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted">
              {t('chat.mentions.title')}
            </p>
            {mentionCandidates.map((candidate, index) => (
              <button
                key={`${candidate.value}:${index}`}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseMention(candidate);
                }}
                onMouseEnter={() => setHighlight(index)}
                className={`flex w-full items-start gap-2 rounded px-2 py-1.5 text-left ${
                  index === highlight ? 'bg-hover' : ''
                }`}
              >
                <span className="mt-0.5 shrink-0 text-muted [&_svg]:size-3.5">{candidate.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] text-foreground">{candidate.label}</span>
                  <span className="block truncate font-mono text-[10px] text-muted">{candidate.detail}</span>
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {slashCandidates.length > 0 ? (
          <div className="absolute bottom-full left-0 z-40 mb-1 w-56 overflow-hidden rounded-md border border-border bg-surface p-1 shadow-lg">
            <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted">
              {t('chat.slash.title')}
            </p>
            {slashCandidates.map((command, index) => (
              <button
                key={command}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  executeSlash(command);
                }}
                onMouseEnter={() => setHighlight(index)}
                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] ${
                  index === highlight ? 'bg-hover text-foreground' : 'text-muted'
                }`}
              >
                <Command className="size-3" />/{command}
              </button>
            ))}
          </div>
        ) : null}

        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 border-b border-border p-2">
            {attachments.map((attachment, index) => (
              <div
                key={`${attachment.name}:${index}`}
                className="flex max-w-full items-center gap-1.5 rounded border border-border bg-background px-1.5 py-1"
              >
                {attachment.kind === 'image' && attachment.dataBase64 ? (
                  <img
                    src={`data:${attachment.mime};base64,${attachment.dataBase64}`}
                    alt=""
                    className="size-7 rounded object-cover"
                  />
                ) : (
                  <FileIcon className="size-3.5 shrink-0 text-muted" />
                )}
                <span className="max-w-36 truncate text-[10px] text-foreground">{attachment.name}</span>
                <span className="hidden text-[10px] text-muted sm:inline">
                  {formatSharedBytes(attachment.size)}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}
                  className="flex size-4 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground"
                  aria-label={t('chat.removeAttachment')}
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            setValue(next);
            updateMenus(next, event.target.selectionStart);
          }}
          onClick={(event) => updateMenus(value, event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length > 0) {
              event.preventDefault();
              void attachFiles(files);
            }
          }}
          rows={1}
          placeholder={modelReady ? t('chat.placeholder') : t('chat.placeholderNoModel')}
          className="block max-h-40 min-h-[40px] w-full resize-none bg-transparent px-3 py-2 text-sm leading-6 text-foreground outline-none placeholder:text-muted/70"
        />

        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <div className="flex min-w-0 items-center gap-0.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                if (event.target.files) void attachFiles(Array.from(event.target.files));
                event.target.value = '';
              }}
            />
            <input
              ref={imageInputRef}
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                if (event.target.files) void attachFiles(Array.from(event.target.files));
                event.target.value = '';
              }}
            />
            <Tooltip content={t('chat.attach')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => fileInputRef.current?.click()}
                aria-label={t('chat.attach')}
              >
                <Paperclip />
              </Button>
            </Tooltip>
            <Tooltip content={t('chat.attachImage')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => imageInputRef.current?.click()}
                aria-label={t('chat.attachImage')}
              >
                <ImageIcon />
              </Button>
            </Tooltip>
            <Tooltip content={t('chat.mentions.title')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => insertAtCursor('@')}
                aria-label={t('chat.mentions.title')}
              >
                <AtSign />
              </Button>
            </Tooltip>
            <Tooltip content={t('chat.slash.title')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => {
                  setValue('/');
                  requestAnimationFrame(() => {
                    textareaRef.current?.focus();
                    textareaRef.current?.setSelectionRange(1, 1);
                    updateMenus('/', 1);
                  });
                }}
                aria-label={t('chat.slash.title')}
              >
                <Command />
              </Button>
            </Tooltip>
            <Tooltip content={t('promptTemplates.open')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => setTemplatesOpen(true)}
                aria-label={t('promptTemplates.open')}
              >
                <FileText />
              </Button>
            </Tooltip>
            {attachments.length > 0 ? (
              <Badge variant="outline" className="ml-1">
                {t('chat.attachments', { count: attachments.length })}
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-[10px] text-muted lg:inline">{t('chat.sendHint')}</span>
            {isRunning ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={onStop}
                disabled={stopping}
              >
                {stopping ? <Loader2 className="animate-spin" /> : <Square />}
                {stopping ? t('chat.stopping') : t('chat.stop')}
              </Button>
            ) : (
              <Tooltip content={!modelReady ? t('chat.noModelWarning') : t('chat.send')}>
                <Button
                  size="sm"
                  className="h-7"
                  onClick={() => void send()}
                  disabled={sending || blocked || !modelReady || (!value.trim() && attachments.length === 0)}
                >
                  {sending ? <Loader2 className="animate-spin" /> : <Send />}
                  {t('chat.send')}
                </Button>
              </Tooltip>
            )}
          </div>
        </div>
      </div>
      <PromptTemplatesDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        onInsert={(templateContent) => insertAtCursor(templateContent)}
      />
    </div>
  );
}
