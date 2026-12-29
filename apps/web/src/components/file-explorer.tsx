'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  EyeOff,
  File,
  FileCode2,
  FileImage,
  FileJson,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Switch,
  Tooltip,
} from '@rumecode/ui';
import { LIMITS } from '@rumecode/shared';
import { useAppSettings } from '@/context/app-settings';
import { api, type RunnerFileNode } from '@/lib/api';
import { extensionFromPath } from '@/lib/language';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEditorStore } from '@/store/editor';
import { useUiStore } from '@/store/ui';
import { useToast } from './toast';
import { TextPromptDialog } from './text-prompt-dialog';
import { ConfirmDialog } from './confirm-dialog';
import { IgnoreFilesDialog } from './ignore-files-dialog';
import { SearchReplaceDialog } from './search-replace-dialog';

function joinPath(directory: string, name: string): string {
  const clean = name.trim().replace(/^\/+|\/+$/g, '');
  return directory ? `${directory}/${clean}` : clean;
}

function FileTypeIcon({
  node,
  expanded,
}: {
  node: RunnerFileNode;
  expanded: boolean;
}) {
  if (node.type === 'directory') {
    return expanded ? (
      <FolderOpen className="size-3.5 text-accent" />
    ) : (
      <Folder className="size-3.5 text-muted" />
    );
  }
  if (node.type === 'symlink') return <FileText className="size-3.5 text-warning" />;
  const ext = extensionFromPath(node.name);
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif'].includes(ext)) {
    return <FileImage className="size-3.5 text-success" />;
  }
  if (['json', 'jsonc'].includes(ext)) return <FileJson className="size-3.5 text-warning" />;
  if (['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'php', 'rb', 'sh', 'bash', 'sql'].includes(ext)) {
    return <FileCode2 className="size-3.5 text-accent" />;
  }
  if (['md', 'markdown', 'txt', 'yml', 'yaml', 'toml', 'ini'].includes(ext)) {
    return <FileText className="size-3.5 text-muted" />;
  }
  return <File className="size-3.5 text-muted" />;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: RunnerFileNode;
}

export function FileExplorer() {
  const { t } = useAppSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const showIgnored = useUiStore((state) => state.showIgnoredFiles);
  const setShowIgnored = useUiStore((state) => state.setShowIgnoredFiles);
  const openRightTab = useUiStore((state) => state.openRightTab);
  const setMobileSidebarOpen = useUiStore((state) => state.setMobileSidebarOpen);

  const [selectedDir, setSelectedDir] = React.useState('');
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = React.useState<ContextMenuState | null>(null);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [createFileDialog, setCreateFileDialog] = React.useState<string | null>(null);
  const [createFolderDialog, setCreateFolderDialog] = React.useState<string | null>(null);
  const [renameNode, setRenameNode] = React.useState<RunnerFileNode | null>(null);
  const [deleteNode, setDeleteNode] = React.useState<RunnerFileNode | null>(null);
  const [ignoreFilesOpen, setIgnoreFilesOpen] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const uploadRef = React.useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = React.useRef('');

  React.useEffect(() => {
    setSelectedDir('');
    setExpanded(new Set());
    setContextMenu(null);
    setSearchOpen(false);
    setIgnoreFilesOpen(false);
  }, [projectId]);

  React.useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const rootQuery = useQuery({
    queryKey: ['tree', projectId, '', showIgnored],
    queryFn: () => api.tree(projectId!, { path: '', depth: 1, showIgnored }),
    enabled: Boolean(projectId),
  });

  const invalidateTree = React.useCallback(() => {
    if (!projectId) return;
    void queryClient.invalidateQueries({ queryKey: ['tree', projectId] });
  }, [projectId, queryClient]);

  const openFile = (node: RunnerFileNode) => {
    if (!projectId) return;
    openRightTab('code');
    const store = useEditorStore.getState();
    store.openFile(node.path, node.name);
    setMobileSidebarOpen(false);
  };

  const toggleDirectory = (node: RunnerFileNode) => {
    setSelectedDir(node.path);
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(node.path)) next.delete(node.path);
      else next.add(node.path);
      return next;
    });
  };

  const startUpload = (directory: string) => {
    uploadTargetRef.current = directory;
    uploadRef.current?.click();
  };

  const uploadFiles = async (files: FileList | File[]) => {
    if (!projectId) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    let succeeded = 0;
    for (const file of list) {
      if (file.size > LIMITS.maxUploadBytes) {
        toast({
          title: t('files.tooLarge', { size: '50 MB' }),
          description: file.name,
          variant: 'error',
        });
        continue;
      }
      try {
        const path = joinPath(uploadTargetRef.current, file.name);
        await api.uploadFile(projectId, path, await file.arrayBuffer());
        succeeded += 1;
      } catch (error) {
        toast({
          title: t('errors.uploadFailed'),
          description: `${file.name}: ${error instanceof Error ? error.message : ''}`,
          variant: 'error',
        });
      }
    }
    setUploading(false);
    if (succeeded > 0) {
      toast({ title: t('files.uploaded'), description: `${succeeded} file(s)`, variant: 'success' });
      invalidateTree();
    }
    if (uploadRef.current) uploadRef.current.value = '';
  };

  const downloadFile = async (node: RunnerFileNode) => {
    if (!projectId) return;
    try {
      const blob = await api.downloadFile(projectId, node.path);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = node.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({
        title: t('errors.exportFailed'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'error',
      });
    }
  };

  const removeNode = async (node: RunnerFileNode) => {
    if (!projectId) return;
    await api.deleteEntry(projectId, node.path);
    const editor = useEditorStore.getState();
    for (const tab of editor.tabs) {
      if (tab.path === node.path || tab.path.startsWith(`${node.path}/`)) {
        editor.closeTab(tab.path);
      }
    }
    if (selectedDir === node.path || selectedDir.startsWith(`${node.path}/`)) {
      setSelectedDir('');
    }
    setDeleteNode(null);
    invalidateTree();
    toast({ title: t('common.delete'), description: node.path, variant: 'success' });
  };

  const openContextMenu = (event: React.MouseEvent, node: RunnerFileNode) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, node });
  };

  if (!projectId) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-4 text-center">
        <Folder className="mb-2 size-5 text-muted" />
        <p className="text-xs font-medium text-foreground">{t('files.noProject')}</p>
        <p className="mt-1 text-[11px] text-muted">{t('files.noProjectHint')}</p>
      </div>
    );
  }

  const contextDirectory =
    contextMenu?.node.type === 'directory' ? contextMenu.node.path : selectedDir;
  const createDirectory = createFileDialog ?? createFolderDialog ?? selectedDir;

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        uploadTargetRef.current = selectedDir;
        void uploadFiles(event.dataTransfer.files);
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">{t('files.title')}</p>
          <p className="truncate text-[10px] text-muted">{selectedDir || '.'}</p>
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip content={t('files.createFile')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={() => setCreateFileDialog(selectedDir)}
              aria-label={t('files.createFile')}
            >
              <FilePlus2 />
            </Button>
          </Tooltip>
          <Tooltip content={t('files.createFolder')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={() => setCreateFolderDialog(selectedDir)}
              aria-label={t('files.createFolder')}
            >
              <FolderPlus />
            </Button>
          </Tooltip>
          <Tooltip content={t('files.upload')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={() => startUpload(selectedDir)}
              disabled={uploading}
              aria-label={t('files.upload')}
            >
              <Upload />
            </Button>
          </Tooltip>
          <Tooltip content={t('ignoreFiles.open')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={() => setIgnoreFilesOpen(true)}
              aria-label={t('ignoreFiles.open')}
            >
              <EyeOff />
            </Button>
          </Tooltip>
          <Tooltip content={t('files.refresh')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={invalidateTree}
              aria-label={t('files.refresh')}
            >
              <RefreshCw />
            </Button>
          </Tooltip>
          <Tooltip content={t('files.searchPlaceholder')}>
            <Button
              variant={searchOpen ? 'secondary' : 'ghost'}
              size="icon-sm"
              className="size-6"
              onClick={() => setSearchOpen((current) => !current)}
              aria-label={t('files.searchPlaceholder')}
            >
              <Search />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted">
          <Switch
            checked={showIgnored}
            onCheckedChange={(checked) => {
              setShowIgnored(checked);
              setExpanded(new Set());
            }}
            aria-label={t('files.hiddenFiles')}
          />
          {t('files.hiddenFiles')}
        </label>
        <input
          ref={uploadRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void uploadFiles(event.target.files);
          }}
        />
      </div>

      {searchOpen ? <FileSearchPanel projectId={projectId} onClose={() => setSearchOpen(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rootQuery.isLoading ? (
          <div className="space-y-1 p-2">
            {[0, 1, 2, 3, 4].map((item) => (
              <div key={item} className="h-6 animate-pulse rounded bg-hover" />
            ))}
          </div>
        ) : null}
        {rootQuery.isError ? (
          <div className="m-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
            {t('files.error')}
          </div>
        ) : null}
        {rootQuery.data?.entries.length === 0 ? (
          <div className="px-3 py-8 text-center text-[11px] text-muted">{t('files.empty')}</div>
        ) : null}
        {rootQuery.data?.entries.map((entry) => (
          <TreeNode
            key={entry.path}
            projectId={projectId}
            node={entry}
            depth={0}
            expanded={expanded}
            showIgnored={showIgnored}
            onToggleDirectory={toggleDirectory}
            onOpenFile={openFile}
            onContextMenu={openContextMenu}
            onMore={(event, node) => {
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
              setContextMenu({ x: rect.right - 180, y: rect.bottom + 2, node });
            }}
          />
        ))}
      </div>

      {contextMenu ? (
        <div
          className="fixed z-[90] w-44 rounded-md border border-border bg-surface p-1 shadow-lg"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          {contextMenu.node.type === 'directory' ? (
            <>
              <ContextItem
                icon={<FolderOpen />}
                label={t('common.open')}
                onClick={() => {
                  toggleDirectory(contextMenu.node);
                  setContextMenu(null);
                }}
              />
              <ContextItem
                icon={<FilePlus2 />}
                label={t('files.createFile')}
                onClick={() => {
                  setCreateFileDialog(contextMenu.node.path);
                  setContextMenu(null);
                }}
              />
              <ContextItem
                icon={<FolderPlus />}
                label={t('files.createFolder')}
                onClick={() => {
                  setCreateFolderDialog(contextMenu.node.path);
                  setContextMenu(null);
                }}
              />
              <ContextItem
                icon={<Upload />}
                label={t('files.upload')}
                onClick={() => {
                  startUpload(contextMenu.node.path);
                  setContextMenu(null);
                }}
              />
            </>
          ) : (
            <ContextItem
              icon={<FileText />}
              label={t('common.open')}
              onClick={() => {
                openFile(contextMenu.node);
                setContextMenu(null);
              }}
            />
          )}
          {contextMenu.node.type === 'file' ? (
            <ContextItem
              icon={<Download />}
              label={t('common.download')}
              onClick={() => {
                void downloadFile(contextMenu.node);
                setContextMenu(null);
              }}
            />
          ) : null}
          <ContextItem
            icon={<Copy />}
            label={t('editor.copyPath')}
            onClick={() => {
              void navigator.clipboard.writeText(contextMenu.node.path);
              toast({ title: t('common.copied'), description: contextMenu.node.path, variant: 'success' });
              setContextMenu(null);
            }}
          />
          <ContextItem
            icon={<Pencil />}
            label={t('files.rename')}
            onClick={() => {
              setRenameNode(contextMenu.node);
              setContextMenu(null);
            }}
          />
          <ContextItem
            icon={<Trash2 />}
            label={t('common.delete')}
            destructive
            onClick={() => {
              setDeleteNode(contextMenu.node);
              setContextMenu(null);
            }}
          />
        </div>
      ) : null}

      <TextPromptDialog
        open={createFileDialog !== null}
        onOpenChange={(open) => {
          if (!open) setCreateFileDialog(null);
        }}
        title={t('files.createFile')}
        label={t('files.namePlaceholder')}
        placeholder="src/new-file.ts"
        confirmLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          if (!projectId) return;
          await api.createEntry(projectId, {
            path: joinPath(createFileDialog ?? '', value),
            content: '',
            directory: false,
          });
          invalidateTree();
        }}
      />
      <TextPromptDialog
        open={createFolderDialog !== null}
        onOpenChange={(open) => {
          if (!open) setCreateFolderDialog(null);
        }}
        title={t('files.createFolder')}
        label={t('files.namePlaceholder')}
        placeholder="components"
        confirmLabel={t('common.create')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          if (!projectId) return;
          await api.createEntry(projectId, {
            path: joinPath(createFolderDialog ?? '', value),
            directory: true,
          });
          invalidateTree();
        }}
      />
      <TextPromptDialog
        open={Boolean(renameNode)}
        onOpenChange={(open) => {
          if (!open) setRenameNode(null);
        }}
        title={t('files.rename')}
        label={t('files.newName')}
        initialValue={renameNode?.name ?? ''}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onSubmit={async (value) => {
          if (!projectId || !renameNode) return;
          if (/[\\/]/.test(value)) {
            throw new Error('Enter a name, not a path.');
          }
          const parent = renameNode.path.includes('/')
            ? renameNode.path.slice(0, renameNode.path.lastIndexOf('/'))
            : '';
          await api.moveEntry(projectId, {
            from: renameNode.path,
            to: joinPath(parent, value),
          });
          invalidateTree();
          setRenameNode(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteNode)}
        onOpenChange={(open) => {
          if (!open) setDeleteNode(null);
        }}
        title={t('common.delete')}
        description={
          deleteNode?.type === 'directory'
            ? t('files.deleteFolderConfirm', { path: deleteNode.path })
            : t('files.deleteConfirm', { path: deleteNode?.path ?? '' })
        }
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={async () => {
          if (deleteNode) await removeNode(deleteNode);
        }}
      />
      <IgnoreFilesDialog
        open={ignoreFilesOpen}
        onOpenChange={setIgnoreFilesOpen}
        projectId={projectId}
      />
      <span className="sr-only">{contextDirectory}</span>
      <span className="sr-only">{createDirectory}</span>
    </div>
  );
}

function ContextItem({
  icon,
  label,
  onClick,
  destructive = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-hover ${
        destructive ? 'text-destructive' : 'text-foreground'
      } [&_svg]:size-3.5 [&_svg]:text-muted`}
    >
      {icon}
      {label}
    </button>
  );
}

function TreeNode({
  projectId,
  node,
  depth,
  expanded,
  showIgnored,
  onToggleDirectory,
  onOpenFile,
  onContextMenu,
  onMore,
}: {
  projectId: string;
  node: RunnerFileNode;
  depth: number;
  expanded: Set<string>;
  showIgnored: boolean;
  onToggleDirectory: (node: RunnerFileNode) => void;
  onOpenFile: (node: RunnerFileNode) => void;
  onContextMenu: (event: React.MouseEvent, node: RunnerFileNode) => void;
  onMore: (event: React.MouseEvent, node: RunnerFileNode) => void;
}) {
  const isDirectory = node.type === 'directory';
  const isExpanded = expanded.has(node.path);
  return (
    <div>
      <div
        className="group flex h-7 cursor-pointer items-center gap-1 rounded px-1 pr-1.5 text-xs hover:bg-hover"
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={() => (isDirectory ? onToggleDirectory(node) : onOpenFile(node))}
        onContextMenu={(event) => onContextMenu(event, node)}
        role="treeitem"
        aria-expanded={isDirectory ? isExpanded : undefined}
      >
        {isDirectory ? (
          <span className="flex size-4 shrink-0 items-center justify-center text-muted">
            {isExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </span>
        ) : (
          <span className="size-4 shrink-0" />
        )}
        <FileTypeIcon node={node} expanded={isExpanded} />
        <span className="min-w-0 flex-1 truncate text-foreground">{node.name}</span>
        {!isDirectory && node.size !== undefined ? (
          <span className="hidden shrink-0 text-[10px] text-muted group-hover:hidden">
            {node.size > 1024 ? `${Math.round(node.size / 1024)}K` : `${node.size}B`}
          </span>
        ) : null}
        <button
          type="button"
          className="hidden size-5 shrink-0 items-center justify-center rounded text-muted hover:bg-border hover:text-foreground group-hover:flex"
          aria-label="File actions"
          onClick={(event) => {
            event.stopPropagation();
            onMore(event, node);
          }}
        >
          <MoreHorizontal className="size-3.5" />
        </button>
      </div>
      {isDirectory && isExpanded ? (
        <DirectoryChildren
          projectId={projectId}
          node={node}
          depth={depth + 1}
          expanded={expanded}
          showIgnored={showIgnored}
          onToggleDirectory={onToggleDirectory}
          onOpenFile={onOpenFile}
          onContextMenu={onContextMenu}
          onMore={onMore}
        />
      ) : null}
    </div>
  );
}

function DirectoryChildren({
  projectId,
  node,
  depth,
  expanded,
  showIgnored,
  onToggleDirectory,
  onOpenFile,
  onContextMenu,
  onMore,
}: {
  projectId: string;
  node: RunnerFileNode;
  depth: number;
  expanded: Set<string>;
  showIgnored: boolean;
  onToggleDirectory: (node: RunnerFileNode) => void;
  onOpenFile: (node: RunnerFileNode) => void;
  onContextMenu: (event: React.MouseEvent, node: RunnerFileNode) => void;
  onMore: (event: React.MouseEvent, node: RunnerFileNode) => void;
}) {
  const { t } = useAppSettings();
  const childrenQuery = useQuery({
    queryKey: ['tree', projectId, node.path, showIgnored],
    queryFn: () =>
      api.tree(projectId, { path: node.path, depth: 1, showIgnored }),
    staleTime: 5000,
  });
  if (childrenQuery.isLoading) {
    return (
      <div className="space-y-1 py-1" style={{ paddingLeft: 28 + depth * 12 }}>
        <div className="h-5 w-32 animate-pulse rounded bg-hover" />
      </div>
    );
  }
  if (childrenQuery.isError) {
    return (
      <p className="px-3 py-1 text-[11px] text-destructive" style={{ paddingLeft: 26 + depth * 12 }}>
        {t('files.error')}
      </p>
    );
  }
  if (!childrenQuery.data?.entries.length) {
    return (
      <p className="px-3 py-1 text-[11px] text-muted" style={{ paddingLeft: 26 + depth * 12 }}>
        {t('files.empty')}
      </p>
    );
  }
  return (
    <>
      {childrenQuery.data.entries.map((entry) => (
        <TreeNode
          key={entry.path}
          projectId={projectId}
          node={entry}
          depth={depth}
          expanded={expanded}
          showIgnored={showIgnored}
          onToggleDirectory={onToggleDirectory}
          onOpenFile={onOpenFile}
          onContextMenu={onContextMenu}
          onMore={onMore}
        />
      ))}
    </>
  );
}

function FileSearchPanel({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const { t } = useAppSettings();
  const openRightTab = useUiStore((state) => state.openRightTab);
  const [query, setQuery] = React.useState('');
  const [replacement, setReplacement] = React.useState('');
  const [replaceOpen, setReplaceOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'files' | 'content'>('files');
  const [regex, setRegex] = React.useState(false);
  const [caseSensitive, setCaseSensitive] = React.useState(false);
  const debounced = useDebouncedValue(query, 300);
  const enabled = debounced.trim().length > 0;
  const canReplace = mode === 'content' && query.trim().length > 0;

  const filesQuery = useQuery({
    queryKey: ['search-files', projectId, debounced],
    queryFn: () => api.searchFiles(projectId, { pattern: debounced.trim() }),
    enabled: enabled && mode === 'files',
  });
  const contentQuery = useQuery({
    queryKey: ['search-content', projectId, debounced, regex, caseSensitive],
    queryFn: () =>
      api.searchContent(projectId, {
        pattern: debounced,
        regex,
        caseSensitive,
      }),
    enabled: enabled && mode === 'content',
  });

  const openResult = (path: string) => {
    const store = useEditorStore.getState();
    store.openFile(path);
    openRightTab('code');
  };

  return (
    <div className="border-b border-border bg-background p-2">
      <div className="flex items-center gap-1.5">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('files.searchPlaceholder')}
          className="h-7 text-xs"
          autoFocus
        />
        <Button variant="ghost" size="icon-sm" className="size-6" onClick={onClose} aria-label={t('common.close')}>
          <X />
        </Button>
      </div>
      <div className="mt-1.5 flex items-center gap-1">
        <Button
          size="sm"
          variant={mode === 'files' ? 'secondary' : 'ghost'}
          className="h-6 px-2 text-[10px]"
          onClick={() => setMode('files')}
        >
          {t('files.title')}
        </Button>
        <Button
          size="sm"
          variant={mode === 'content' ? 'secondary' : 'ghost'}
          className="h-6 px-2 text-[10px]"
          onClick={() => setMode('content')}
        >
          {t('tools.search_content')}
        </Button>
        {mode === 'content' ? (
          <>
            <Button
              size="sm"
              variant={regex ? 'secondary' : 'ghost'}
              className="h-6 px-1.5 font-mono text-[10px]"
              onClick={() => setRegex((current) => !current)}
            >
              .*
            </Button>
            <Button
              size="sm"
              variant={caseSensitive ? 'secondary' : 'ghost'}
              className="h-6 px-1.5 font-mono text-[10px]"
              onClick={() => setCaseSensitive((current) => !current)}
            >
              Aa
            </Button>
          </>
        ) : null}
      </div>
      {mode === 'content' ? (
        <div className="mt-1.5 flex items-center gap-1.5">
          <Input
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            placeholder={t('searchReplace.replacePlaceholder')}
            className="h-7 font-mono text-xs"
            spellCheck={false}
            autoComplete="off"
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-7 shrink-0 px-2 text-[10px]"
            onClick={() => setReplaceOpen(true)}
            disabled={!canReplace}
          >
            {t('editor.replaceAll')}
          </Button>
        </div>
      ) : null}
      {enabled ? (
        <div className="mt-2 max-h-48 overflow-y-auto rounded-md border border-border">
          {mode === 'files' && filesQuery.isFetching ? (
            <p className="px-2 py-2 text-[11px] text-muted">{t('common.loading')}</p>
          ) : null}
          {mode === 'files' && filesQuery.data?.matches.length === 0 ? (
            <p className="px-2 py-2 text-[11px] text-muted">{t('sidebar.noResults')}</p>
          ) : null}
          {mode === 'files'
            ? filesQuery.data?.matches.map((match) => (
                <button
                  key={match.path}
                  type="button"
                  onClick={() => openResult(match.path)}
                  className="block w-full truncate border-b border-border px-2 py-1.5 text-left text-[11px] text-foreground last:border-b-0 hover:bg-hover"
                >
                  {match.path}
                </button>
              ))
            : null}
          {mode === 'content' && contentQuery.data?.matches.length === 0 ? (
            <p className="px-2 py-2 text-[11px] text-muted">{t('sidebar.noResults')}</p>
          ) : null}
          {mode === 'content'
            ? contentQuery.data?.matches.map((match, index) => (
                <button
                  key={`${match.path}:${match.line}:${index}`}
                  type="button"
                  onClick={() => openResult(match.path)}
                  className="block w-full border-b border-border px-2 py-1.5 text-left last:border-b-0 hover:bg-hover"
                >
                  <span className="block truncate font-mono text-[10px] text-accent">
                    {match.path}:{match.line}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">{match.text}</span>
                </button>
              ))
            : null}
        </div>
      ) : null}
      <div className="mt-1.5 flex gap-1.5">
        <Badge variant="outline">
          {mode === 'files' ? t('files.title') : t('tools.search_content')}
        </Badge>
      </div>
      <SearchReplaceDialog
        open={replaceOpen}
        onOpenChange={setReplaceOpen}
        projectId={projectId}
        pattern={query}
        replacement={replacement}
        regex={regex}
        caseSensitive={caseSensitive}
      />
    </div>
  );
}
