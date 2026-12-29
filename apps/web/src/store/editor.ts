'use client';

import { create } from 'zustand';
import { languageFromPath } from '@/lib/language';

export interface EditorTab {
  path: string;
  name: string;
  language: string;
}

export interface EditorDraft {
  value: string;
  savedValue: string;
  dirty: boolean;
  loaded: boolean;
}

interface EditorState {
  tabs: EditorTab[];
  activePath: string | null;
  drafts: Record<string, EditorDraft>;
  selection: { path: string; text: string } | null;
  openFile: (path: string, name?: string) => void;
  closeTab: (path: string) => void;
  closeAll: () => void;
  setActiveTab: (path: string | null) => void;
  initializeDraft: (path: string, content: string) => void;
  setDraft: (path: string, value: string) => void;
  markSaved: (path: string, savedValue: string) => void;
  syncSavedContent: (path: string, value: string) => void;
  discardDraft: (path: string) => void;
  setSelection: (selection: { path: string; text: string } | null) => void;
  clearAll: () => void;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  tabs: [],
  activePath: null,
  drafts: {},
  selection: null,
  openFile: (path, name) => {
    const existing = get().tabs.find((tab) => tab.path === path);
    if (!existing) {
      set((state) => ({
        tabs: [
          ...state.tabs,
          {
            path,
            name: name ?? path.split('/').pop() ?? path,
            language: languageFromPath(path),
          },
        ],
        activePath: path,
      }));
    } else {
      set({ activePath: path });
    }
  },
  closeTab: (path) => {
    set((state) => {
      const tabs = state.tabs.filter((tab) => tab.path !== path);
      const drafts = { ...state.drafts };
      delete drafts[path];
      const activePath =
        state.activePath === path
          ? tabs[tabs.length - 1]?.path ?? null
          : state.activePath;
      const selection =
        state.selection?.path === path ? null : state.selection;
      return { tabs, activePath, drafts, selection };
    });
  },
  closeAll: () => set({ tabs: [], activePath: null, drafts: {}, selection: null }),
  setActiveTab: (activePath) => set({ activePath }),
  initializeDraft: (path, content) => {
    set((state) => {
      if (state.drafts[path]?.loaded) return state;
      return {
        drafts: {
          ...state.drafts,
          [path]: {
            value: content,
            savedValue: content,
            dirty: false,
            loaded: true,
          },
        },
      };
    });
  },
  setDraft: (path, value) => {
    set((state) => {
      const current = state.drafts[path] ?? {
        value: '',
        savedValue: '',
        dirty: false,
        loaded: true,
      };
      return {
        drafts: {
          ...state.drafts,
          [path]: {
            ...current,
            value,
            dirty: value !== current.savedValue,
            loaded: true,
          },
        },
      };
    });
  },
  markSaved: (path, savedValue) => {
    set((state) => {
      const current = state.drafts[path];
      if (!current) return state;
      return {
        drafts: {
          ...state.drafts,
          [path]: {
            ...current,
            savedValue,
            dirty: current.value !== savedValue,
          },
        },
      };
    });
  },
  syncSavedContent: (path, value) => {
    set((state) => {
      if (!state.tabs.some((tab) => tab.path === path)) return state;
      return {
        drafts: {
          ...state.drafts,
          [path]: {
            value,
            savedValue: value,
            dirty: false,
            loaded: true,
          },
        },
      };
    });
  },
  discardDraft: (path) => {
    set((state) => {
      const current = state.drafts[path];
      if (!current) return state;
      return {
        drafts: {
          ...state.drafts,
          [path]: {
            ...current,
            value: current.savedValue,
            dirty: false,
          },
        },
      };
    });
  },
  setSelection: (selection) => set({ selection }),
  clearAll: () => set({ tabs: [], activePath: null, drafts: {}, selection: null }),
}));
