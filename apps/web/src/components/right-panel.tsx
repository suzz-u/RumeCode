'use client';

import type { ReactNode } from 'react';
import {
  Code2,
  Eye,
  GitCompare,
  Globe,
  Info,
  ListChecks,
  PanelRightClose,
} from 'lucide-react';
import { Button, Tooltip } from '@rumecode/ui';
import { useAppSettings } from '@/context/app-settings';
import { useUiStore, type RightTab } from '@/store/ui';
import { EditorPanel } from './editor-panel';
import { PreviewPanel } from './preview-panel';
import { DiffPanel } from './diff-panel';
import { TasksPanel } from './tasks-panel';
import { WebPreviewPanel } from './web-preview-panel';
import { ProjectInfoPanel } from './project-info-panel';

const TABS: Array<{
  id: RightTab;
  icon: ReactNode;
}> = [
  { id: 'code', icon: <Code2 /> },
  { id: 'preview', icon: <Eye /> },
  { id: 'diff', icon: <GitCompare /> },
  { id: 'tasks', icon: <ListChecks /> },
  { id: 'web', icon: <Globe /> },
  { id: 'info', icon: <Info /> },
];

export function RightPanel() {
  const { t } = useAppSettings();
  const rightTab = useUiStore((state) => state.rightTab);
  const setRightTab = useUiStore((state) => state.setRightTab);
  const setRightVisible = useUiStore((state) => state.setRightVisible);
  const setMobileRightOpen = useUiStore((state) => state.setMobileRightOpen);

  const labelFor = (tab: RightTab): string => {
    if (tab === 'code') return t('panels.code');
    if (tab === 'preview') return t('panels.preview');
    if (tab === 'diff') return t('panels.diff');
    if (tab === 'tasks') return t('panels.tasks');
    if (tab === 'web') return t('panels.web');
    return t('panels.info');
  };

  return (
    <section className="flex h-full min-h-0 flex-col border-l border-border bg-surface">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-sidebar pl-1 pr-1.5">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
          {TABS.map((tab) => {
            const active = tab.id === rightTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightTab(tab.id)}
                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] transition-colors [&_svg]:size-3.5 ${
                  active
                    ? 'bg-surface text-foreground'
                    : 'text-muted hover:bg-hover hover:text-foreground'
                }`}
                aria-pressed={active}
              >
                {tab.icon}
                <span className="hidden xl:inline">{labelFor(tab.id)}</span>
              </button>
            );
          })}
        </div>
        <Tooltip content={t('panels.toggleRight')}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 shrink-0"
            onClick={() => {
              setRightVisible(false);
              setMobileRightOpen(false);
            }}
            aria-label={t('panels.toggleRight')}
          >
            <PanelRightClose />
          </Button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1">
        {rightTab === 'code' ? <EditorPanel /> : null}
        {rightTab === 'preview' ? <PreviewPanel /> : null}
        {rightTab === 'diff' ? <DiffPanel /> : null}
        {rightTab === 'tasks' ? <TasksPanel /> : null}
        {rightTab === 'web' ? <WebPreviewPanel /> : null}
        {rightTab === 'info' ? <ProjectInfoPanel /> : null}
      </div>
    </section>
  );
}
